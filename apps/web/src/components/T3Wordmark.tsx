/* oxlint-disable shadcn/no-raw-colors -- The PassToken mark uses its own fixed palette. */
import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
      <rect width="64" height="64" rx="15" fill="#211747" />
      <path
        d="M13 33v-6a9 9 0 0 1 9-9h19l-5-5 4-4 12 12-12 12-4-4 5-5H22a3 3 0 0 0-3 3v6z"
        fill="#fff"
      />
      <path
        d="M51 31v6a9 9 0 0 1-9 9H23l5 5-4 4-12-12 12-12 4 4-5 5h19a3 3 0 0 0 3-3v-6z"
        fill="#7ff1c8"
      />
    </svg>
  );
}
