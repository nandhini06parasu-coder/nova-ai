
import os
from datetime import datetime, timedelta, timezone

import jwt
from jwt.exceptions import PyJWTError
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from openai import OpenAI
from pwdlib import PasswordHash
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import Base, engine, get_db
from models import User, Conversation, Message
from schemas import UserCreate, UserLogin, UserResponse

# Load environment variables
load_dotenv()

SECRET_KEY = os.getenv("SECRET_KEY")

if not SECRET_KEY:
    raise RuntimeError("SECRET_KEY is missing")

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60

# OpenAI client
client = OpenAI()

# Password hashing
password_hash = PasswordHash.recommended()

# Create database tables
Base.metadata.create_all(bind=engine)

# FastAPI application
app = FastAPI(title="Nova AI API")

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "https://nova-ai-six-ivory.vercel.app"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

security = HTTPBearer(auto_error=False)


# Request models

class ChatRequest(BaseModel):
    message: str = Field(min_length=1)
    conversation_id: int | None = None


# Authentication helpers

def create_access_token(user_id: int):
    expire = datetime.now(timezone.utc) + timedelta(
        minutes=ACCESS_TOKEN_EXPIRE_MINUTES
    )

    payload = {
        "sub": str(user_id),
        "exp": expire
    }

    return jwt.encode(
        payload,
        SECRET_KEY,
        algorithm=ALGORITHM
    )


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
):
    if credentials is None:
        raise HTTPException(
            status_code=401,
            detail="Please sign in first"
        )

    try:
        payload = jwt.decode(
            credentials.credentials,
            SECRET_KEY,
            algorithms=[ALGORITHM]
        )

        user_id = int(payload.get("sub"))

    except (PyJWTError, TypeError, ValueError):
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired login session"
        )

    user = db.query(User).filter(User.id == user_id).first()

    if not user:
        raise HTTPException(
            status_code=401,
            detail="User not found"
        )

    return user


# Home endpoint

@app.get("/")
def home():
    return {
        "message": "Welcome to Nova AI Backend!",
        "status": "Backend is running successfully"
    }


# User registration

@app.post("/signup", response_model=UserResponse)
def signup(
    request: UserCreate,
    db: Session = Depends(get_db)
):
    existing_user = db.query(User).filter(
        User.email == request.email
    ).first()

    if existing_user:
        raise HTTPException(
            status_code=400,
            detail="Email is already registered"
        )

    new_user = User(
        username=request.username,
        email=request.email,
        hashed_password=password_hash.hash(request.password)
    )

    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    return new_user


# User login

@app.post("/signin")
def signin(
    request: UserLogin,
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(
        User.email == request.email
    ).first()

    if not user or not password_hash.verify(
        request.password,
        user.hashed_password
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password"
        )

    access_token = create_access_token(user.id)

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email
        }
    }


# AI chat endpoint

@app.post("/chat")
def chat(
    request: ChatRequest,
    db: Session = Depends(get_db),
    credentials: HTTPAuthorizationCredentials = Depends(security)
):
    current_user = None
    conversation = None

    # Optional authentication for guest users
    if credentials is not None:
        try:
            payload = jwt.decode(
                credentials.credentials,
                SECRET_KEY,
                algorithms=[ALGORITHM]
            )

            user_id = int(payload.get("sub"))

            current_user = db.query(User).filter(
                User.id == user_id
            ).first()

            if not current_user:
                raise HTTPException(
                    status_code=401,
                    detail="User not found"
                )

        except (PyJWTError, TypeError, ValueError):
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired login session"
            )

    # Create or retrieve conversation for signed-in users
    if current_user:
        if request.conversation_id is not None:
            conversation = db.query(Conversation).filter(
                Conversation.id == request.conversation_id,
                Conversation.user_id == current_user.id
            ).first()

            if not conversation:
                raise HTTPException(
                    status_code=404,
                    detail="Conversation not found"
                )
        else:
            conversation = Conversation(
                title=request.message[:60],
                user_id=current_user.id
            )

            db.add(conversation)
            db.flush()

    # Generate AI response
    try:
        response = client.responses.create(
            model="gpt-6-luna",
            input=request.message
        )

        reply = response.output_text

        # Save messages for signed-in users
        if current_user and conversation:
            user_message = Message(
                role="user",
                content=request.message,
                conversation_id=conversation.id
            )

            assistant_message = Message(
                role="assistant",
                content=reply,
                conversation_id=conversation.id
            )

            db.add(user_message)
            db.add(assistant_message)
            db.commit()

            conversation_id = conversation.id

        else:
            conversation_id = None

        return {
            "reply": reply,
            "conversation_id": conversation_id
        }

    except Exception as error:
        db.rollback()
        print("Chat error:", error)

        raise HTTPException(
            status_code=502,
            detail="AI response could not be generated. Please try again."
        )


# Get all conversations

@app.get("/conversations")
def get_conversations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    conversations = (
        db.query(Conversation)
        .filter(Conversation.user_id == current_user.id)
        .order_by(Conversation.created_at.desc())
        .all()
    )

    return [
        {
            "id": conversation.id,
            "title": conversation.title,
            "created_at": conversation.created_at
        }
        for conversation in conversations
    ]


# Get one conversation with messages

@app.get("/conversations/{conversation_id}")
def get_conversation(
    conversation_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    conversation = db.query(Conversation).filter(
        Conversation.id == conversation_id,
        Conversation.user_id == current_user.id
    ).first()

    if not conversation:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found"
        )

    messages = (
        db.query(Message)
        .filter(Message.conversation_id == conversation.id)
        .order_by(Message.id.asc())
        .all()
    )

    return {
        "id": conversation.id,
        "title": conversation.title,
        "messages": [
            {
                "id": message.id,
                "role": message.role,
                "content": message.content,
                "created_at": message.created_at
            }
            for message in messages
        ]
    }


# Delete a conversation

@app.delete("/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    conversation = db.query(Conversation).filter(
        Conversation.id == conversation_id,
        Conversation.user_id == current_user.id
    ).first()

    if not conversation:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found"
        )

    db.delete(conversation)
    db.commit()

    return {
        "message": "Conversation deleted successfully"
    }
