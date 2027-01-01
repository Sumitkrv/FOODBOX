import { Component } from "react";
import { AlertTriangle } from "lucide-react";

/**
 * Accessible error boundary preventing uncaught React render errors from blanking the screen.
 * Does not leak stack traces or internal identifiers to visitors.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 py-16 text-center text-gray-900">
          <AlertTriangle className="h-10 w-10 text-amber-700" aria-hidden="true" />
          <h1 className="mt-4 text-2xl font-extrabold">Something went wrong loading this page</h1>
          <p className="mt-2 max-w-md text-sm text-gray-600">
            Please reload the page to try again. Your cart, account, and orders remain safely saved on the server.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => window.location.reload()} className="btn-primary">Reload page</button>
            <a href="/" className="btn-secondary">Return home</a>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
