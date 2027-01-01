// Small Markdown renderer for src/papers/*.md. Covers only what the papers use: ## and ### headings,
// paragraphs, flat lists, pipe tables, fenced code, bold, code, links, plus two block extensions:
//   ```latex … ```   looked up in `formulas` (TeX source -> HTML)
//   {{figure:name}}  looked up in `figures`
// Anything it does not know throws, so a paper never publishes half-rendered.
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const slugify = (t) => t.toLowerCase().replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-");

function inline(t) {
  const keep = [];
  const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  t = t.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`)).replace(/\\([^\w\s])/g, (_, c) => hold(esc(c)));
  t = esc(t)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, (_, label, url) => `<a href="${url}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  if (/\]\(|\*\*|\*Diagram/.test(t)) throw new Error(`markdown: unrendered syntax in: ${t}`);
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
}

export function renderMarkdown(src, { formulas = {}, figures = {} } = {}) {
  const lines = src.replace(/\r/g, "").split("\n");
  const out = [];
  const toc = [];
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => inline(c.trim()));
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = l.match(/^(#{2,3}) (.+)$/))) {
      const level = m[1].length, id = slugify(m[2]);
      if (level === 2) toc.push([id, inline(m[2])]);
      out.push(`<h${level} id="${id}">${inline(m[2])}</h${level}>`);
      i++;
    } else if ((m = l.match(/^```(\w*)$/))) {
      const end = lines.indexOf("```", i + 1);
      if (end < 0) throw new Error("markdown: unclosed code block");
      const code = lines.slice(i + 1, end).join("\n").trim();
      if (m[1] === "latex") {
        if (!formulas[code]) throw new Error(`markdown: no HTML for formula: ${code}`);
        out.push(`<div class="formula">${formulas[code]}</div>`);
      } else out.push(`<pre><code>${esc(code)}</code></pre>`);
      i = end + 1;
    } else if ((m = l.match(/^\{\{figure:([\w-]+)\}\}$/))) {
      if (!figures[m[1]]) throw new Error(`markdown: unknown figure ${m[1]}`);
      out.push(figures[m[1]]);
      i++;
    } else if (l.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const [head, , ...body] = rows;
      out.push(`<table><thead><tr>${cells(head).map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
    } else if (/^(- |\d+\. )/.test(l)) {
      const tag = l.startsWith("- ") ? "ul" : "ol", re = tag === "ul" ? /^- (.+)$/ : /^\d+\. (.+)$/;
      const items = [];
      for (; i < lines.length; i++) {
        const item = lines[i].match(re);
        if (item) items.push(item[1]);
        else if (lines[i].trim() || !re.test(lines[i + 1] || "")) break;
      }
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
    } else {
      if (/^(#|>|!|<|\s)/.test(l)) throw new Error(`markdown: unsupported block: ${l}`);
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#|\||```|- |\d+\. |\{\{)/.test(lines[i])) para.push(lines[i++]);
      out.push(`<p>${inline(para.join(" "))}</p>`);
    }
  }
  return { html: out.join("\n"), toc };
}
