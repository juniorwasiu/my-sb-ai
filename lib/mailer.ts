import nodemailer from "nodemailer";

export interface SendEmailInput {
  to: string;
  subject: string;
  content: string;
  subtitle?: string;
  bookingCode?: string;
  ctaLabel?: string;
  ctaUrl?: string;
}

export interface SendEmailResult {
  ok: boolean;
  messageId?: string;
  to: string;
  subject: string;
  portUsed?: number;
  error?: string;
}

/**
 * Deterministically strips all em-dashes (Unicode U+2014 and HTML entities)
 * and replaces them with clean, natural punctuation.
 */
export function stripEmDashes(input: string): string {
  return String(input ?? "")
    .replace(/\s*(?:\u2014|&mdash;|&#8212;|&#x2014;)\s*/gi, ", ")
    .replace(/,\s*,+/g, ",")
    .trim();
}

/**
 * Strips raw unrendered markdown symbols from plain-text fields (subjects, subtitles, text fallback).
 */
export function sanitizePlainText(input: string): string {
  return stripEmDashes(input)
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z]*\n?|```/gi, ""))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineHtml(raw: string): string {
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const idx = placeholders.push(html) - 1;
    return `%%HTML_TOKEN_${idx}%%`;
  };

  let out = escapeHtml(stripEmDashes(raw));

  // 1. Markdown links [label](https://...)
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    (_, label: string, url: string) =>
      stash(
        `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#0f766e;text-decoration:underline;font-weight:600;word-break:break-word;">${label}</a>`,
      ),
  );

  // 2. Inline code containing a URL (`https://...`) -> make it clickable!
  out = out.replace(
    /`(https?:\/\/[^`\s]+)`/g,
    (_, url: string) =>
      stash(
        `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#0f766e;text-decoration:underline;font-family:Consolas,Monaco,monospace;font-size:13px;word-break:break-all;">${url}</a>`,
      ),
  );

  // 3. Regular inline code `text` (stashed so inner symbols are not mangled)
  out = out.replace(/`([^`]+)`/g, (_, codeText: string) =>
    stash(
      `<code style="background:#f1f5f9;color:#0f172a;padding:2px 6px;border-radius:5px;border:1px solid #e2e8f0;font-family:Consolas,Monaco,monospace;font-size:13px;">${codeText}</code>`,
    ),
  );

  // 4. Bare URLs (http:// or https://), preserving trailing sentence punctuation outside the link
  out = out.replace(
    /(https?:\/\/[^\s<>"')]+)/g,
    (match: string) => {
      const cleanUrl = match.replace(/[.,;!?]+$/, "");
      const trailing = match.slice(cleanUrl.length);
      return `${stash(
        `<a href="${cleanUrl}" target="_blank" rel="noopener noreferrer" style="color:#0f766e;text-decoration:underline;font-weight:500;word-break:break-all;">${cleanUrl}</a>`,
      )}${trailing}`;
    },
  );

  // 5. Bold **text** or __text__
  out = out.replace(
    /\*\*([^*]+)\*\*/g,
    '<strong style="color:#0f172a;font-weight:600;">$1</strong>',
  );
  out = out.replace(
    /__([^_]+)__/g,
    '<strong style="color:#0f172a;font-weight:600;">$1</strong>',
  );

  // 6. Italic *text* (avoid mangling multiplication expressions like 2 * 3 * 4)
  out = out.replace(
    /(^|[^*\w])\*([^\s*\n](?:[^*\n]*?[^\s*\n])?)\*(?!\*)/g,
    "$1<em>$2</em>",
  );

  // 7. Restore stashed HTML tokens
  out = out.replace(
    /%%HTML_TOKEN_(\d+)%%/g,
    (_, idx: string) => placeholders[Number(idx)] ?? "",
  );
  return out;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Converts AI markdown/plain text into clean, styled, email-client-safe HTML blocks.
 */
function renderContentBlocksHtml(rawContent: string): string {
  const clean = stripEmDashes(rawContent).replace(/\r\n/g, "\n");
  const lines = clean.split("\n");
  const blocks: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    // Fenced code block (```lang ... ```)
    const fenceStart = line.match(/^```([a-zA-Z0-9_+-]*)$/);
    if (fenceStart) {
      const lang = fenceStart[1] || "code";
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith("```")) {
        i++;
      }
      const escapedCode = escapeHtml(stripEmDashes(codeLines.join("\n")));
      blocks.push(
        `<div style="margin:16px 0;border:1px solid #334155;border-radius:10px;overflow:hidden;background:#0f172a;">
          <div style="background:#1e293b;padding:7px 14px;font-family:Consolas,Monaco,monospace;font-size:11px;font-weight:600;color:#94a3b8;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #334155;">${escapeHtml(lang)}</div>
          <pre style="margin:0;padding:14px 16px;overflow-x:auto;font-family:Consolas,Monaco,'Courier New',monospace;font-size:13px;line-height:1.55;color:#e2e8f0;white-space:pre;"><code>${escapedCode}</code></pre>
        </div>`,
      );
      continue;
    }

    // Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }

      const ths = headers
        .map(
          (h) =>
            `<th align="left" style="padding:10px 12px;background:#f8fafc;border-bottom:2px solid #e2e8f0;color:#334155;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.03em;">${formatInlineHtml(h)}</th>`,
        )
        .join("");

      const trs = rows
        .map((r, rowIdx) => {
          const bg = rowIdx % 2 === 1 ? "#f8fafc" : "#ffffff";
          const tds = headers
            .map(
              (_, colIdx) =>
                `<td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;color:#1e293b;font-size:13px;line-height:1.45;">${formatInlineHtml(r[colIdx] ?? "")}</td>`,
            )
            .join("");
          return `<tr style="background:${bg};">${tds}</tr>`;
        })
        .join("");

      blocks.push(
        `<div style="margin:16px 0;overflow-x:auto;border:1px solid #e2e8f0;border-radius:10px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`,
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const fontSize = level === 1 ? "20px" : level === 2 ? "17px" : "15px";
      blocks.push(
        `<h${level} style="margin:20px 0 8px 0;color:#0f172a;font-size:${fontSize};font-weight:700;line-height:1.35;">${formatInlineHtml(headingMatch[2])}</h${level}>`,
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i++;
      }
      const lis = items
        .map(
          (item) =>
            `<li style="margin:6px 0;color:#334155;font-size:14px;line-height:1.6;">${formatInlineHtml(item)}</li>`,
        )
        .join("");
      blocks.push(
        `<ul style="margin:10px 0 14px 0;padding-left:20px;">${lis}</ul>`,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      const lis = items
        .map(
          (item) =>
            `<li style="margin:6px 0;color:#334155;font-size:14px;line-height:1.6;">${formatInlineHtml(item)}</li>`,
        )
        .join("");
      blocks.push(
        `<ol style="margin:10px 0 14px 0;padding-left:22px;">${lis}</ol>`,
      );
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(line)) {
      blocks.push(
        `<hr style="border:none;border-top:1px solid #e2e8f0;margin:18px 0;" />`,
      );
      i++;
      continue;
    }

    // Paragraph (combine consecutive plain lines)
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(```|#{1,4}\s+|[-*+]\s+|\d+\.\s+|[-*_]{3,}$)/.test(lines[i].trim()) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      `<p style="margin:0 0 12px 0;color:#334155;font-size:14px;line-height:1.65;">${formatInlineHtml(paraLines.join(" "))}</p>`,
    );
  }

  return blocks.join("\n");
}

export function buildFormattedEmailHtml(input: {
  subject: string;
  subtitle?: string;
  content: string;
  bookingCode?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  senderAddress?: string;
}): string {
  const safeTitle = escapeHtml(sanitizePlainText(input.subject));
  const safeSubtitle = input.subtitle
    ? escapeHtml(sanitizePlainText(input.subtitle))
    : "";
  const bodyHtml = renderContentBlocksHtml(input.content);
  const nowStr = new Date().toLocaleString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const cleanBookingCode = input.bookingCode
    ? escapeHtml(sanitizePlainText(input.bookingCode).toUpperCase())
    : "";

  const bookingCodeBlock = cleanBookingCode
    ? `<div style="margin:0 0 20px 0;padding:16px 20px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:10px;text-align:center;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0f766e;margin-bottom:6px;">Booking Code</div>
        <div style="font-family:Consolas,Monaco,'Courier New',monospace;font-size:26px;font-weight:800;letter-spacing:0.14em;color:#0f172a;">${cleanBookingCode}</div>
      </div>`
    : "";

  const ctaBlock =
    input.ctaLabel && input.ctaUrl && /^https?:\/\//i.test(input.ctaUrl)
      ? `<div style="margin:24px 0 6px 0;">
          <a href="${escapeHtml(input.ctaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 22px;border-radius:8px;">${escapeHtml(sanitizePlainText(input.ctaLabel))}</a>
          <div style="margin-top:8px;font-size:12px;color:#64748b;word-break:break-all;">Direct link: <a href="${escapeHtml(input.ctaUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0f766e;text-decoration:underline;">${escapeHtml(input.ctaUrl)}</a></div>
        </div>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 16px rgba(15,23,42,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#0f172a 0%,#134e4a 100%);padding:24px 28px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#99f6e4;margin-bottom:6px;">
                My AI Assistant Report | ${escapeHtml(nowStr)}
              </div>
              <div style="font-size:21px;font-weight:700;color:#ffffff;line-height:1.3;">
                ${safeTitle}
              </div>
              ${
                safeSubtitle
                  ? `<div style="font-size:13px;color:#cbd5e1;margin-top:6px;line-height:1.45;">${safeSubtitle}</div>`
                  : ""
              }
            </td>
          </tr>
          <tr>
            <td style="padding:26px 28px;">
              ${bookingCodeBlock}
              ${bodyHtml}
              ${ctaBlock}
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 28px;font-size:12px;color:#64748b;line-height:1.5;">
              Sent via My AI Assistant (${escapeHtml(sanitizePlainText(input.senderAddress || process.env.SMTP_OUTREACH_USER || "noreply@thebigverify.site"))}).
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  // Final deterministic guard: zero em-dashes anywhere in outgoing HTML
  return stripEmDashes(html);
}

function getSmtpConfig() {
  const host = (process.env.SMTP_OUTREACH_HOST || "mail.privateemail.com").trim();
  const primaryPort = Number(process.env.SMTP_OUTREACH_PORT || "465");
  const fallbackRaw = process.env.SMTP_OUTREACH_PORTS || "465,587";
  const ports = Array.from(
    new Set(
      [primaryPort, ...fallbackRaw.split(",").map((p) => Number(p.trim()))].filter(
        (p) => Number.isFinite(p) && p > 0,
      ),
    ),
  );
  const user = (process.env.SMTP_OUTREACH_USER || "noreply@thebigverify.site").trim();
  const pass = process.env.SMTP_OUTREACH_PASS || "";
  const fromName = sanitizePlainText(
    process.env.SMTP_FROM_NAME || "My AI Sports Assistant",
  );
  return { host, ports, user, pass, fromName };
}

export async function sendFormattedEmail(
  input: SendEmailInput,
): Promise<SendEmailResult> {
  const to = String(input.to || "").trim();
  const subject = sanitizePlainText(input.subject || "Report from My AI Assistant");
  const text = sanitizePlainText(input.content || "");

  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { ok: false, to, subject, error: "Please provide a valid recipient email address." };
  }

  const { host, ports, user, pass, fromName } = getSmtpConfig();
  if (!user || !pass) {
    return {
      ok: false,
      to,
      subject,
      error: "SMTP credentials (SMTP_OUTREACH_USER / SMTP_OUTREACH_PASS) are not configured in .env.local.",
    };
  }

  const html = buildFormattedEmailHtml({
    subject,
    subtitle: input.subtitle,
    content: input.content,
    bookingCode: input.bookingCode,
    ctaLabel: input.ctaLabel,
    ctaUrl: input.ctaUrl,
    senderAddress: user,
  });

  let lastError = "Unknown SMTP error";
  for (const port of ports) {
    const secure = port === 465;
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      connectionTimeout: 6000,
      greetingTimeout: 6000,
      socketTimeout: 10000,
    });

    try {
      const info = await transporter.sendMail({
        from: `"${fromName}" <${user}>`,
        to,
        subject,
        text,
        html,
      });
      return {
        ok: true,
        messageId: info.messageId,
        to,
        subject,
        portUsed: port,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      transporter.close();
    }
  }

  return {
    ok: false,
    to,
    subject,
    error: `Failed to send email via ${host} (tried ports ${ports.join(", ")}): ${lastError}`,
  };
}
