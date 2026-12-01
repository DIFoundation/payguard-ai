// Makes the jest-dom matchers (toBeInTheDocument, toHaveTextContent, ...) known to TypeScript.
// vitest.setup.ts registers them at runtime, but `next build` type-checks test files as well, and it
// only sees what is part of the TypeScript program. This file is types only and ships no code.
import "@testing-library/jest-dom/vitest";
