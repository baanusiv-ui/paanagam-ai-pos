import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected application error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FAF6F0] dark:bg-[#141010] p-6">
          <div className="max-w-lg w-full bg-white dark:bg-[#1D1716] border border-[#E6DDD0] dark:border-[#2E2422] rounded-xl p-6 space-y-4">
            <h2 className="text-xl font-semibold text-[#6B1D2F] dark:text-[#EAB344]">
              Paanagam Business OS — Safe Recovery
            </h2>
            <p className="text-sm text-[#6B5D57] dark:text-[#B6A9A2] break-words">
              {this.state.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-[#6B1D2F] text-white text-sm font-medium hover:opacity-90"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
