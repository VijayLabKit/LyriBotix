import { Component } from "react";
import { LyriBotixLogo } from "./LyriBotixLogo";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("LyriBotix UI Catch:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-screen">
          <LyriBotixLogo showSub={false} />
          <h2 className="section-title">Session Reset Required</h2>
          <p className="sub-title">
            Something went wrong. Reset your LyriBotix session and launch the studio cleanly.
          </p>
          {this.state.error && (
            <pre className="error-detail">{String(this.state.error)}</pre>
          )}
          <button
            className="btn btn-accent"
            onClick={() => {
              Object.keys(localStorage)
                .filter((key) => key.startsWith("lyribotix_"))
                .forEach((key) => localStorage.removeItem(key));
              try {
                sessionStorage.clear();
              } catch {
                // ignore
              }
              window.location.href = "/";
            }}
          >
            Reset & Launch Studio
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
