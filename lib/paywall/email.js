let injected = null;

export function setEmailAdapterForTests(adapter) {
  injected = adapter;
}

async function sendWithResend({ to, subject, text }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.PAYWALL_EMAIL_FROM,
      to: [to],
      subject,
      text,
    }),
  });
  if (!response.ok) {
    throw new Error("email_send_failed");
  }
}

export async function sendRestoreEmail({ to, url }) {
  const payload = {
    to,
    subject: "Restore your SecureGRC guide access",
    text:
      "Use this single-use link within 15 minutes to restore access to the paid guides:\n\n" +
      `${url}\n\n` +
      "If you did not ask for this, you can ignore this email.",
  };
  if (injected) return injected(payload);
  return sendWithResend(payload);
}
