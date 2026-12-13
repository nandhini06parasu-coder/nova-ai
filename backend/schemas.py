
from pydantic import BaseModel, EmailStr, Field


# User registration
class UserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=100)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


# User login
class UserLogin(BaseModel):
    email: EmailStr
    password: str


# User information returned by the API
class UserResponse(BaseModel):
    id: int
    username: str
    email: EmailStr

    class Config:
        from_attributes = True
