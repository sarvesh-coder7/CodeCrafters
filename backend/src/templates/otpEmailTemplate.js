function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[ch]));
}

function buildOtpEmail({ purpose, otp, fullName = "" }) {
    const isLogin = purpose === "login";
    const subject = isLogin
        ? "Your BriefReady Login Verification Code"
        : "Verify Your Email – BriefReady";

    const heading = isLogin ? "Verify Your Identity" : "Welcome to BriefReady";
    const safeName = escapeHtml(fullName.trim());
    const greeting = safeName ? `Hi ${safeName},` : "Hello,";

    const intro = isLogin
        ? "We received a login request for your BriefReady account. Enter the 6-digit verification code below to complete your sign-in."
        : "Thank you for registering with BriefReady. Enter the 6-digit verification code below to verify your email address and activate your account.";

    const text = [
        greeting,
        "",
        intro,
        "",
        `Verification Code: ${otp}`,
        "",
        "This code expires in 5 minutes and can only be used once.",
        "Security warning: Never share this code with anyone. BriefReady staff will never ask for your verification code."
    ].join("\n");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#0b0d12;font-family:Arial,Helvetica,sans-serif;color:#e5e7eb;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0b0d12;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#141821;border:1px solid #262c3a;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:24px 28px;border-bottom:1px solid #222836;background-color:#10141c;">
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="width:34px;height:34px;background-color:#ffffff;color:#0b0d12;font-weight:700;font-size:18px;border-radius:8px;text-align:center;line-height:34px;">B</td>
                  <td style="padding-left:12px;font-size:19px;font-weight:700;color:#ffffff;letter-spacing:0.4px;">BriefReady</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <p style="margin:0 0 8px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#9ca3af;">EMAIL VERIFICATION</p>
              <h1 style="margin:0 0 14px;font-size:22px;color:#ffffff;">${escapeHtml(heading)}</h1>
              <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#d1d5db;">${greeting}</p>
              <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#d1d5db;">${escapeHtml(intro)}</p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px;">
                <tr>
                  <td align="center" style="background-color:#0b0e14;border:1px solid #333c4f;border-radius:10px;padding:18px 16px;">
                    <span style="font-family:'Courier New',Courier,monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:#ffffff;">${escapeHtml(otp)}</span>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#d1d5db;">
                This verification code expires in <strong style="color:#ffffff;">5 minutes</strong> and can be used only once.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="background-color:#1b1f2a;border-left:3px solid #f59e0b;border-radius:6px;padding:12px 14px;font-size:13px;line-height:1.5;color:#cbd5e1;">
                    <strong style="color:#fbbf24;">Security Warning:</strong> Never share this verification code with anyone. BriefReady team members will never ask you for this code.
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;border-top:1px solid #222836;font-size:12px;color:#6b7280;text-align:center;">
              © 2026 BriefReady · If you did not request this code, you can safely ignore this email.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    return { subject, html, text };
}

module.exports = {
    buildOtpEmail
};
