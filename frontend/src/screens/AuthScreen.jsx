import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { login, signup } from "../api";
import { useApp } from "../hooks/useApp";
import { LyriBotixLogo } from "../components/LyriBotixLogo";
import { LANGUAGES, toggleLanguage } from "../utils/languages";

export default function AuthScreen() {
  const { onAuth } = useApp();
  const [mode, setMode] = useState("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [preferredLanguages, setPreferredLanguages] = useState([]);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isSignUp = mode === "signup";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError("");

    if (isSignUp && name.trim().length < 2) {
      setError("Please enter your name.");
      return;
    }
    if (!email.trim()) {
      setError("Please enter your email.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }
    if (isSignUp && password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (isSignUp && preferredLanguages.length === 0) {
      setError("Choose at least one preferred language.");
      return;
    }

    setLoading(true);
    try {
      const data = isSignUp
        ? await signup(name.trim(), email.trim(), password, preferredLanguages)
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
    setPassword("");
    setShowPassword(false);
  };

  return (
    <main className="auth-screen">
      <div className="auth-body">
        <div className="auth-brand">
          <LyriBotixLogo size="lg" showSub={false} />
          <p className="auth-tagline">Music that learns your taste</p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {isSignUp && (
            <label className="auth-field">
              <span className="sr-only">Name</span>
              <input
                className="input-field"
                type="text"
                name="name"
                placeholder="Name"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label="Name"
                disabled={loading}
                required
              />
            </label>
          )}

          <label className="auth-field">
            <span className="sr-only">Email</span>
            <input
              className="input-field"
              type="email"
              name="email"
              placeholder="Email address"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-label="Email"
              disabled={loading}
              required
            />
          </label>

          <div className="password-field">
            <input
              type={showPassword ? "text" : "password"}
              name="password"
              placeholder="Password"
              autoComplete={isSignUp ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-label="Password"
              disabled={loading}
              required
            />
            <button
              type="button"
              className="password-toggle"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
              tabIndex={0}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          {isSignUp && (
            <div className="language-picker" role="group" aria-label="Preferred languages">
              <span className="form-label">Preferred languages</span>
              <div className="language-chips">
                {LANGUAGES.map((lang) => {
                  const active = preferredLanguages.includes(lang);
                  return (
                    <button
                      key={lang}
                      type="button"
                      className={`language-chip${active ? " active" : ""}`}
                      aria-pressed={active}
                      disabled={loading}
                      onClick={() => setPreferredLanguages((prev) => toggleLanguage(prev, lang))}
                    >
                      {lang}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <div className="auth-error" role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn btn-accent btn-block auth-submit"
            disabled={loading}
            aria-busy={loading}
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

        <button
          type="button"
          className="auth-switch"
          onClick={toggleMode}
          disabled={loading}
        >
          {isSignUp ? "Already have an account? Sign in" : "New here? Create an account"}
        </button>
      </div>
    </main>
  );
}
