import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { login, signup } from "../api";
import { useApp } from "../hooks/useApp";
import AuthCollage from "../components/AuthCollage";
import { LyriBotixLogo } from "../components/LyriBotixLogo";

export default function AuthScreen() {
  const { onAuth } = useApp();
  const [mode, setMode] = useState("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isSignUp = mode === "signup";

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (isSignUp && !name.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }

    setLoading(true);
    try {
      const data = isSignUp
        ? await signup(name.trim(), email.trim(), password)
        : await login(email.trim(), password);
      onAuth(data);
    } catch (err) {
      setError(err.message || "Authentication failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const toggleMode = () => {
    setMode(isSignUp ? "signin" : "signup");
    setError("");
    setShowPassword(false);
  };

  return (
    <div className="auth-screen">
      <AuthCollage />

      <div className="auth-body">
        <LyriBotixLogo size="lg" showSub={false} />
        <h1 className="auth-title">
          {isSignUp ? "Create your account" : "Sign in to your music"}
        </h1>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="auth-error" role="alert">
              {error}
            </div>
          )}

          {isSignUp && (
            <input
              className="input-field"
              type="text"
              name="name"
              placeholder="Your name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="Name"
            />
          )}

          <input
            className="input-field"
            type="email"
            name="email"
            placeholder="Email address"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label="Email"
          />

          <div className="password-field">
            <input
              type={showPassword ? "text" : "password"}
              name="password"
              placeholder="Password"
              autoComplete={isSignUp ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-label="Password"
            />
            <button
              type="button"
              className="password-toggle"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          <button
            type="submit"
            className="btn btn-accent btn-block auth-submit"
            disabled={loading}
          >
            {loading
              ? isSignUp
                ? "Creating account..."
                : "Signing in..."
              : isSignUp
                ? "Create Account"
                : "Sign In"}
          </button>
        </form>

        <div className="auth-divider">OR</div>

        <button
          type="button"
          className="btn btn-secondary btn-block"
          onClick={toggleMode}
          disabled={loading}
        >
          {isSignUp ? "Sign in instead" : "Create a new account"}
        </button>
      </div>
    </div>
  );
}
