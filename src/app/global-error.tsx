"use client";

// Root error boundary for the App Router: reports errors that escape
// every other boundary (including the root layout) to Sentry, then shows
// Next's generic error page. Sentry is a no-op without a DSN.
import * as Sentry from "@sentry/nextjs";
import NextError from "next/error";
import { useEffect } from "react";

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html>
      <body>
        {/* The App Router does not expose status codes; 0 renders a generic message. */}
        <NextError statusCode={0} />
      </body>
    </html>
  );
}
