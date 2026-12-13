import { Fragment } from "react";
import { CodeBlockFrame, type CodeBlockFrameProps } from "./docs-code-frame";
import { highlightLines } from "./docs-code-highlight";

export { CopyButton, stripShellPrompt } from "./docs-code-frame";
export { InlineCode } from "./docs-inline-code";

/**
 * A code block, highlighted on the server.
 *
 * No "use client" on purpose: this runs where the highlighter is, turns the
 * code into coloured spans, and hands them to the client frame as children.
 * The Wrap toggle and the copy button are the frame's, over HTML that was
 * already made. A client component must not import this file (it would pull
 * the highlighter into the browser); one that needs a block takes it as a
 * prop or children from a server parent, or uses CodeBlockFrame for code it
 * only has at runtime, as the API playground does.
 */
export function CodeBlock({
  code,
  language = "json",
  ...rest
}: CodeBlockFrameProps) {
  const lines = highlightLines(code, language);

  return (
    <CodeBlockFrame code={code} language={language} {...rest}>
      {lines?.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && "\n"}
          {line.map((token, j) => (
            <span key={j} style={{ color: token.color }}>
              {token.content}
            </span>
          ))}
        </Fragment>
      ))}
    </CodeBlockFrame>
  );
}
