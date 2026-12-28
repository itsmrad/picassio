import { createTransport } from "nodemailer";
import type { Logger } from "pino";
import type { Config } from "./env.ts";

const TEXTS = {
  reset: {
    subject: "Choose a new password",
    before: "Someone asked for a new password for your Picassio account. Choose one here:",
    after:
      "The link works once, for one hour. Your API keys will stop working too. Make new ones in Settings. Your webhooks will be paused. If this was not you, ignore this email. Your password stays the same.",
  },
  invite: {
    subject: "You are invited to a project",
    before: "Someone invited you to work on their video project in Picassio. See who it is here:",
    after:
      "The link works once, for 7 days, with an account that has this email address. If you did not expect it, ignore this email.",
  },
  exists: {
    subject: "You already have an account",
    before:
      "Someone tried to create a Picassio account with this address, but it already has one. If this was you, sign in as you did before. If that does not work, choose a new password here:",
    after: "If this was not you, ignore this email. Nothing has changed.",
  },
  confirm: {
    subject: "Confirm your email address",
    before: "Confirm that this is the email address of your Picassio account:",
    after: "The link works for one hour. If you did not make an account, ignore this email.",
  },
};

/**
 * Sends the emails about an account. Undefined when this server has no mail server; during
 * development the link is then written to the console.
 */
export function createMail({ SMTP_URL, MAIL_FROM, NODE_ENV }: Config, log: Logger) {
  if (!SMTP_URL && NODE_ENV !== "development") return undefined;
  const server = SMTP_URL ? createTransport(SMTP_URL) : undefined;
  /** Returns at once: a wait or an error would tell the caller that the address has an account. */
  return (address: string, kind: keyof typeof TEXTS, link: string): void => {
    const { subject, before, after } = TEXTS[kind];
    // Not our log, which hides links like this one.
    if (!server) {
      console.info(`${subject}: ${link}`);
      return;
    }
    const href = link.replaceAll("&", "&amp;");
    server
      .sendMail({
        from: MAIL_FROM,
        to: { name: "", address },
        subject,
        text: `${before}\n\n${link}\n\n${after}\n`,
        html: `<p>${before}</p><p><a href="${href}">${subject}</a></p><p>${after}</p>`,
      })
      // The whole error can hold the address.
      .catch(({ code, responseCode }) => log.error({ code, responseCode }, "email was not sent"));
  };
}
