function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[ch]));
}

function formatSpacedOtp(otp) {
    return String(otp || "")
        .trim()
        .split("")
        .join(" ");
}

function buildOtpEmail({ purpose, otp, fullName = "", isResend = false, expiryMinutes = 5 }) {
    const isLogin = purpose === "login";
    const mins = Number(expiryMinutes) > 0 ? Number(expiryMinutes) : 5;
    const expiryLabel = `${mins} minute${mins === 1 ? "" : "s"}`;
    const currentYear = new Date().getFullYear();

    let subject;
    if (isResend) {
        subject = "Your New BriefReady Verification Code";
    } else if (isLogin) {
        subject = "Your BriefReady Login Verification Code";
    } else {
        subject = "Verify Your Email – Welcome to BriefReady";
    }

    const eyebrow = isLogin ? "EMAIL VERIFICATION" : "ACCOUNT VERIFICATION";
    let heading = isLogin ? "Verify Your Identity" : "Verify Your Email";
    if (isResend) {
        heading = isLogin ? "New Login Verification Code" : "New Email Verification Code";
    }

    const safeName = escapeHtml(fullName.trim());
    const greeting = safeName ? `Hello ${safeName},` : "Hello there,";

    let intro;
    if (isResend) {
        intro = isLogin
            ? "Here is your new login verification code for BriefReady. Please use the code below to complete your sign-in."
            : "Here is your new email verification code for BriefReady. Please use the code below to verify your email address.";
    } else if (isLogin) {
        intro = "We received a login request for your BriefReady account. Please use the verification code below to complete your sign-in.";
    } else {
        intro = "Welcome to BriefReady. Please use the verification code below to verify your email address and activate your account.";
    }

    const cleanOtp = escapeHtml(String(otp || "").trim());
    const spacedOtp = escapeHtml(formatSpacedOtp(otp));

    const text = [
        "BriefReady",
        "",
        heading,
        "",
        greeting,
        "",
        intro,
        "",
        `Your Verification Code: ${cleanOtp}`,
        "",
        `This verification code expires in ${expiryLabel} and can be used only once.`,
        "",
        "Security reminder: Never share your verification code with anyone. BriefReady team members will never ask you for this code.",
        "",
        `© ${currentYear} BriefReady`,
        "If you did not request this verification code, you can safely ignore this email."
    ].join("\n");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${escapeHtml(subject)}</title>
  <style>
    @media only screen and (max-width: 600px) {
      .email-wrapper { padding: 20px 12px !important; }
      .email-card-body { padding: 26px 20px !important; }
      .email-header { padding: 22px 20px 16px !important; }
      .email-footer { padding: 18px 20px 24px !important; }
      .otp-code { font-size: 26px !important; letter-spacing: 6px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#F7F5F0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171A24;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F5F0;">
    <tr>
      <td align="center" class="email-wrapper" style="padding:36px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;width:100%;background-color:#FFFFFF;border:1px solid #E8E6E0;border-radius:14px;overflow:hidden;">
          <!-- Brand Header -->
          <tr>
            <td class="email-header" style="padding:26px 32px 18px;border-bottom:1px solid #E8E6E0;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="center" valign="middle" style="width:34px;height:34px;background-color:#171A24;border-radius:8px;color:#FFFFFF;font-size:17px;font-weight:700;line-height:34px;text-align:center;">B</td>
                  <td valign="middle" style="padding-left:11px;font-size:18px;font-weight:700;color:#171A24;letter-spacing:-0.2px;">BriefReady</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td class="email-card-body" style="padding:28px 32px 24px;">
              <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#C5A15A;">${escapeHtml(eyebrow)}</p>
              <h1 style="margin:0 0 16px;font-size:23px;line-height:1.3;font-weight:700;color:#171A24;">${escapeHtml(heading)}</h1>
              <p style="margin:0 0 10px;font-size:15px;line-height:1.6;color:#171A24;">${greeting}</p>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.65;color:#4B5563;">${escapeHtml(intro)}</p>

              <!-- OTP Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;">
                <tr>
                  <td align="center" style="background-color:#F5F3EE;border:1px solid #E8E6E0;border-radius:12px;padding:22px 16px;">
                    <div class="otp-code" style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,Courier,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#171A24;line-height:1.2;text-align:center;">${spacedOtp}</div>
                    <p style="margin:10px 0 0;font-size:11px;font-weight:600;letter-spacing:1.3px;text-transform:uppercase;color:#717784;">YOUR VERIFICATION CODE</p>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 20px;font-size:13.5px;line-height:1.55;color:#171A24;text-align:center;">
                This verification code expires in <strong>${escapeHtml(expiryLabel)}</strong> and can be used only once.
              </p>

              <!-- Security Notice -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="background-color:#FAF8F3;border:1px solid #E8E6E0;border-radius:10px;padding:14px 16px;">
                    <p style="margin:0 0 4px;font-size:13px;font-weight:700;color:#9A7B38;">Security Reminder</p>
                    <p style="margin:0;font-size:13px;line-height:1.55;color:#525866;">
                      Never share your verification code with anyone. BriefReady team members will never ask you for this code.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td class="email-footer" style="padding:18px 32px 26px;border-top:1px solid #E8E6E0;text-align:center;">
              <p style="margin:0 0 6px;font-size:12px;color:#717784;">&copy; ${currentYear} BriefReady</p>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#717784;">If you did not request this verification code, you can safely ignore this email.</p>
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
