
import ReactMarkdown from "react-markdown";
import { useState, useEffect, useRef } from "react";
import "./App.css";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

function App() {
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [currentTitle, setCurrentTitle] = useState("New Conversation");
  const [loading, setLoading] = useState(false);

  const [screen, setScreen] = useState(() => {
    return (
      localStorage.getItem("nova_mode") === "guest" ||
      sessionStorage.getItem("nova_token")
    )
      ? "chat"
      : "auth";
  });

  const [authMode, setAuthMode] = useState("signin");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem("nova_user")) || null;
    } catch {
      return null;
    }
  });

  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [historyError, setHistoryError] = useState("");

  const messagesEndRef = useRef(null);

  // Automatically scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
    });
  }, [messages, loading]);

  // Common authorization headers
  const getAuthHeaders = () => {
    const token = sessionStorage.getItem("nova_token");

    return token
      ? { Authorization: `Bearer ${token}` }
      : {};
  };

  // Load saved conversations
  const loadConversations = async () => {
    const token = sessionStorage.getItem("nova_token");

    if (!token) {
      setConversations([]);
      return;
    }

    try {
      const response = await fetch(
        `${API_URL}/conversations`,
        {
          headers: getAuthHeaders(),
        }
      );

      if (response.status === 401) {
        signOut();
        return;
      }

      if (!response.ok) {
        throw new Error("Could not load chat history");
      }

      const data = await response.json();
      setConversations(data);
      setHistoryError("");
    } catch (error) {
      console.error("History error:", error);
      setHistoryError("Unable to load chat history.");
    }
  };

  // Load history after signed-in user enters chat
  useEffect(() => {
    if (screen === "chat" && sessionStorage.getItem("nova_token")) {
      loadConversations();
    }
  }, [screen, user]);

  // Continue as guest
  const continueAsGuest = () => {
    localStorage.setItem("nova_mode", "guest");
    setUser(null);
    setScreen("chat");
  };

  // Sign up or sign in
  const handleAuth = async (e) => {
    e.preventDefault();

    setAuthError("");
    setAuthMessage("");
    setAuthLoading(true);

    const endpoint =
      authMode === "signup" ? "/signup" : "/signin";

    const body =
      authMode === "signup"
        ? { username, email, password }
        : { email, password };

    try {
      const response = await fetch(`${API_URL}${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.detail || "Something went wrong. Please try again."
        );
      }

      if (authMode === "signup") {
        setAuthMode("signin");
        setPassword("");
        setAuthMessage(
          "Account created successfully! Please sign in."
        );
      } else {
        sessionStorage.setItem("nova_token", data.access_token);
        sessionStorage.setItem(
          "nova_user",
          JSON.stringify(data.user)
        );

        localStorage.removeItem("nova_mode");

        setUser(data.user);
        setScreen("chat");
        setPassword("");
      }
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthLoading(false);
    }
  };

  // Sign out
  const signOut = () => {
    sessionStorage.removeItem("nova_token");
    sessionStorage.removeItem("nova_user");
    localStorage.removeItem("nova_mode");

    setUser(null);
    setMessages([]);
    setMessage("");
    setConversationId(null);
    setConversations([]);
    setCurrentTitle("New Conversation");
    setScreen("auth");
    setAuthMode("signin");
  };

  // Start a new conversation
  const startNewChat = () => {
    setMessages([]);
    setMessage("");
    setConversationId(null);
    setCurrentTitle("New Conversation");
  };

  // Open an existing conversation
  const openConversation = async (id) => {
    try {
      const response = await fetch(
        `${API_URL}/conversations/${id}`,
        {
          headers: getAuthHeaders(),
        }
      );

      if (response.status === 401) {
        signOut();
        return;
      }

      if (!response.ok) {
        throw new Error("Could not open conversation");
      }

      const data = await response.json();

      setConversationId(data.id);
      setCurrentTitle(data.title);
      setMessages(data.messages);
      setMessage("");
      setHistoryError("");
    } catch (error) {
      console.error("Open conversation error:", error);
      setHistoryError("Unable to open this conversation.");
    }
  };

  // Delete a conversation
  const deleteConversation = async (id) => {
    const confirmed = window.confirm(
      "Are you sure you want to delete this conversation?"
    );

    if (!confirmed) return;

    try {
      const response = await fetch(
        `${API_URL}/conversations/${id}`,
        {
          method: "DELETE",
          headers: getAuthHeaders(),
        }
      );

      if (response.status === 401) {
        signOut();
        return;
      }

      if (!response.ok) {
        throw new Error("Could not delete conversation");
      }

      setConversations((prev) =>
        prev.filter((conversation) => conversation.id !== id)
      );

      if (conversationId === id) {
        startNewChat();
      }
    } catch (error) {
      console.error("Delete error:", error);
      setHistoryError("Unable to delete conversation.");
    }
  };

  // Send message and save conversation
  const sendMessage = async () => {
    if (!message.trim() || loading) return;

    const currentMessage = message.trim();

    const userMessage = {
      id: Date.now(),
      role: "user",
      content: currentMessage,
    };

    setMessages((prev) => [...prev, userMessage]);
    setMessage("");
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          message: currentMessage,
          conversation_id: conversationId,
        }),
      });

      if (response.status === 401) {
        signOut();
        throw new Error("Your session expired. Please sign in again.");
      }

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(
          errorData.detail || "Backend request failed"
        );
      }

      const data = await response.json();

      if (data.conversation_id) {
        setConversationId(data.conversation_id);

        // Update title and refresh saved conversations
        if (!conversationId) {
          setCurrentTitle(currentMessage.slice(0, 60));
        }

        await loadConversations();
      }

      const botMessage = {
        id: Date.now() + 1,
        role: "assistant",
        content: data.reply,
      };

      setMessages((prev) => [...prev, botMessage]);
    } catch (error) {
      console.error("Chat error:", error);

      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: "assistant",
          content:
            error.message ||
            "Sorry, I couldn't connect to the backend. Please try again.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  // Send message when Enter is pressed
  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  // Authentication screen
  if (screen === "auth") {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="auth-logo">
            <span className="logo-icon">✦</span>
            <h1>Nova AI</h1>
          </div>

          <h2>
            {authMode === "signin"
              ? "Welcome back"
              : "Create your account"}
          </h2>

          <p className="auth-subtitle">
            {authMode === "signin"
              ? "Sign in to continue your journey."
              : "Join Nova AI and start exploring."}
          </p>

          <form onSubmit={handleAuth}>
            {authMode === "signup" && (
              <input
                type="text"
                placeholder="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                minLength={3}
                maxLength={100}
                required
              />
            )}

            <input
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />

            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              maxLength={128}
              required
            />

            {authError && (
              <p className="auth-error">{authError}</p>
            )}

            {authMessage && (
              <p className="auth-success">{authMessage}</p>
            )}

            <button
              type="submit"
              className="auth-submit"
              disabled={authLoading}
            >
              {authLoading
                ? "Please wait..."
                : authMode === "signin"
                ? "Sign In"
                : "Create Account"}
            </button>
          </form>

          <p className="auth-switch">
            {authMode === "signin"
              ? "Don't have an account?"
              : "Already have an account?"}

            <button
              type="button"
              onClick={() => {
                setAuthMode(
                  authMode === "signin" ? "signup" : "signin"
                );
                setAuthError("");
                setAuthMessage("");
              }}
            >
              {authMode === "signin" ? "Sign Up" : "Sign In"}
            </button>
          </p>

          <div className="auth-divider">
            <span>OR</span>
          </div>

          <button
            className="guest-button"
            onClick={continueAsGuest}
          >
            Continue as Guest
          </button>
        </div>
      </div>
    );
  }

  // Main chat screen
  return (
    <div className="app-container">
      <aside className="sidebar">
        <div className="logo">
          <span className="logo-icon">✦</span>
          <h2>Nova AI</h2>
        </div>

        <button className="new-chat" onClick={startNewChat}>
          + New Chat
        </button>

        <div className="sidebar-section">
          <p className="section-title">YOUR CHATS</p>

          {historyError && (
            <p className="auth-error">{historyError}</p>
          )}

          {!user ? (
            <p className="empty-history">
              Sign in to save your conversations.
            </p>
          ) : conversations.length === 0 ? (
            <p className="empty-history">
              No conversations yet
            </p>
          ) : (
            <div className="conversation-list">
              {conversations.map((conversation) => (
                <div
                  key={conversation.id}
                  className={`conversation-item ${
                    conversationId === conversation.id
                      ? "active"
                      : ""
                  }`}
                >
                  <button
                    className="conversation-open"
                    onClick={() =>
                      openConversation(conversation.id)
                    }
                    title={conversation.title}
                  >
                    {conversation.title}
                  </button>

                  <button
                    className="conversation-delete"
                    onClick={() =>
                      deleteConversation(conversation.id)
                    }
                    aria-label="Delete conversation"
                    title="Delete conversation"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sidebar-bottom">
          <p>⚙ Settings</p>
          <p>👤 {user ? user.username : "Guest"}</p>

          <button className="signout-button" onClick={signOut}>
            {user ? "Sign Out" : "Exit Guest Mode"}
          </button>
        </div>
      </aside>

      <main className="chat-area">
        <header className="topbar">
          <span>{currentTitle}</span>
          <span className="status">● AI Online</span>
        </header>

        <section className="messages-container">
          {messages.length === 0 ? (
            <div className="welcome-section">
              <div className="welcome-icon">✦</div>

              <h1>
                Welcome to <span>Nova AI</span>
              </h1>

              <p className="subtitle">
                Your intelligent AI assistant.
                Ask questions, explore ideas and learn something new.
              </p>

              <div className="suggestions">
                {[
                  "Explain artificial intelligence",
                  "Help me write code",
                  "Give me project ideas",
                  "Teach me something new",
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    onClick={() => setMessage(suggestion)}
                  >
                    ✦ {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="messages-list">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`message-row ${msg.role}`}
                >
                  <div className="message-avatar">
                    {msg.role === "user" ? "U" : "✦"}
                  </div>

                  <div className="message-bubble">
                    {msg.role === "assistant" ? (
                      <ReactMarkdown>
                        {msg.content}
                      </ReactMarkdown>
                    ) : (
                      msg.content
                    )}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="message-row assistant">
                  <div className="message-avatar">✦</div>

                  <div className="message-bubble typing">
                    Nova AI is thinking...
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </section>

        <div className="input-container">
          <textarea
            placeholder="Message Nova AI..."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            rows="1"
          />

          <button
            className="send-button"
            onClick={sendMessage}
            disabled={!message.trim() || loading}
            aria-label="Send message"
          >
            ↑
          </button>

          <p className="input-note">
            Nova AI can make mistakes. Verify important information.
          </p>
        </div>
      </main>
    </div>
  );
}

export default App;
