import { Component } from "react";
import { Link } from "react-router-dom";

export default class RouteBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main
        role="alert"
        className="min-h-screen grid place-content-center gap-5 text-center px-6"
      >
        <h1 className="font-display text-3xl font-bold">This page couldn't load</h1>
        <p className="text-text-secondary">Check your connection and try again.</p>
        <button className="btn-gold" onClick={() => window.location.reload()}>
          Reload page
        </button>
        <Link to="/" className="underline">
          Go home
        </Link>
      </main>
    );
  }
}
