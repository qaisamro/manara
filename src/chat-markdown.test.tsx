import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ChatMarkdown } from "./chat-markdown";

it("renders code and mathematical notation while dropping raw HTML and external images", () => {
  const html = renderToStaticMarkup(<ChatMarkdown text={"**Explanation**\n\n```sql\nSELECT id FROM courses;\n```\n\n$x^2$\n\n<script>alert(1)</script>\n\n![example](https://example.test/tracker.png)"} />);
  expect(html).toContain("<strong>Explanation</strong>");
  expect(html).toContain("language-sql");
  expect(html).toContain("class=\"katex\"");
  expect(html).not.toContain("<script");
  expect(html).not.toContain("tracker.png");
});
