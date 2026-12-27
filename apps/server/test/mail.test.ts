import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createMailer } from "../src/mail/index.js";
import { ConsoleMailer, type MailMessage, type Mailer } from "../src/mail/mailer.js";
import { ResendMailer } from "../src/mail/resend.js";
import { SmtpMailer } from "../src/mail/smtp.js";
import { inviteEmail, signInCodeEmail } from "../src/mail/templates.js";
import { bearer, lastCode, makeApp, sessionToken, signIn } from "./helpers.js";

const base = { NODE_ENV: "test", JWT_SECRET: "test-secret-at-least-16-chars" };

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

describe("choosing a mailer", () => {
  it("defaults to the console mailer, so local dev needs no email account", () => {
    expect(createMailer(loadConfig(base), () => {})).toBeInstanceOf(ConsoleMailer);
  });

  it("requires the provider's credentials", () => {
    expect(() => loadConfig({ ...base, MAILER: "resend" })).toThrow(/RESEND_API_KEY/);
    expect(() => loadConfig({ ...base, MAILER: "smtp" })).toThrow(/SMTP_URL/);
    expect(createMailer(loadConfig({ ...base, MAILER: "resend", RESEND_API_KEY: "re_x" }), () => {})).toBeInstanceOf(
      ResendMailer,
    );
    expect(
      createMailer(loadConfig({ ...base, MAILER: "smtp", SMTP_URL: "smtps://u:p@smtp.example.com:465" }), () => {}),
    ).toBeInstanceOf(SmtpMailer);
  });
});

describe("Resend mailer", () => {
  it("posts the email to Resend's API with the key", async () => {
    const fetchFn = vi.fn(async () => new Response('{"id":"1"}', { status: 200 }));
    const mailer = new ResendMailer("re_test", "Postbox <hi@postbox.dev>", fetchFn as unknown as typeof fetch);
    await mailer.send({ to: "a@x.io", subject: "Hi", text: "Hello", html: "<p>Hello</p>" });

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_test");
    expect(JSON.parse(String(init.body))).toEqual({
      from: "Postbox <hi@postbox.dev>",
      to: ["a@x.io"],
      subject: "Hi",
      text: "Hello",
      html: "<p>Hello</p>",
    });
  });

  it("throws with Resend's explanation when it refuses", async () => {
    const fetchFn = async () => new Response('{"message":"domain not verified"}', { status: 403 });
    const mailer = new ResendMailer("re_test", "x@y.z", fetchFn as unknown as typeof fetch);
    await expect(mailer.send({ to: "a@x.io", subject: "s", text: "t" })).rejects.toThrow(/403.*domain not verified/);
  });
});

describe("SMTP mailer", () => {
  it("hands the message to the transport with the sender", async () => {
    const sendMail = vi.fn(async () => ({}));
    const mailer = new SmtpMailer({ sendMail } as never, "Postbox <me@gmail.com>");
    await mailer.send({ to: "a@x.io", subject: "s", text: "t" });
    expect(sendMail).toHaveBeenCalledWith({ from: "Postbox <me@gmail.com>", to: "a@x.io", subject: "s", text: "t" });
  });
});

describe("email content", () => {
  it("escapes names in invite HTML and never includes a code", () => {
    const mail = inviteEmail("new@x.io", { email: "a@x.io", displayName: "<script>" }, "Trip & <b>fun</b>", "https://app");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("Trip &amp; &lt;b&gt;fun&lt;/b&gt;");
    expect(mail.text).not.toMatch(/\b\d{6}\b/);
    expect(mail.subject).toContain('"Trip & <b>fun</b>"');
  });

  it("puts the code in the subject, text and HTML of the sign-in email", () => {
    const mail = signInCodeEmail("a@x.io", "123456", "https://app");
    expect(mail.subject).toContain("123456");
    expect(mail.text).toContain("123456");
    expect(mail.html).toContain("123456");
  });
});

describe("invites and failures", () => {
  it("emails people who haven't joined, but not people who have", async () => {
    const t = await makeApp();
    close = () => t.app.close();
    const asha = await signIn(t, "asha@x.io");
    await signIn(t, "ravi@x.io");
    await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: bearer(asha.token),
      payload: { emails: ["ravi@x.io", "newbie@x.io"], name: "Trip plan" },
    });
    const invites = t.mailer.list().filter((m) => m.subject.includes("added you"));
    expect(invites.map((m) => m.to)).toEqual(["newbie@x.io"]);
    expect(invites[0]!.subject).toBe('asha added you to "Trip plan" on Postbox');
  });

  it("limits how many invites one sender can send", async () => {
    const t = await makeApp();
    close = () => t.app.close();
    const asha = await signIn(t, "asha@x.io");
    for (let i = 0; i < 25; i++) {
      await t.app.inject({
        method: "POST",
        url: "/api/chats",
        headers: bearer(asha.token),
        payload: { emails: [`person${i}@x.io`] },
      });
    }
    expect(t.mailer.list().filter((m) => m.subject.includes("added you"))).toHaveLength(20);
  });

  it("still creates the chat when the invite can't be sent, and reports a failed code email clearly", async () => {
    class FlakyMailer implements Mailer {
      inner = new ConsoleMailer(() => {});
      failFor = new Set<string>();
      async send(m: MailMessage) {
        if (this.failFor.has(m.to)) throw new Error("provider down");
        await this.inner.send(m);
      }
    }
    const mailer = new FlakyMailer();
    const { app } = await buildApp({ config: loadConfig(base), mailer, logger: false });
    close = () => app.close();

    await app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "asha@x.io" } });
    const verify = await app.inject({
      method: "POST",
      url: "/api/auth/verify",
      payload: { email: "asha@x.io", code: lastCode(mailer.inner as ConsoleMailer, "asha@x.io") },
    });
    const token = sessionToken(verify);

    mailer.failFor.add("newbie@x.io");
    const chat = await app.inject({
      method: "POST",
      url: "/api/chats",
      headers: bearer(token),
      payload: { emails: ["newbie@x.io"] },
    });
    expect(chat.statusCode).toBe(201);

    const code = await app.inject({ method: "POST", url: "/api/auth/request-code", payload: { email: "newbie@x.io" } });
    expect(code.statusCode).toBe(502);
    expect(code.json().error).toMatch(/couldn't send the email/);
  });

  it("limits code requests per client IP across different emails", async () => {
    const t = await makeApp();
    close = () => t.app.close();
    const ask = (i: number) =>
      t.app.inject({
        method: "POST",
        url: "/api/auth/request-code",
        payload: { email: `p${i}@x.io` },
        remoteAddress: "203.0.113.7",
      });
    for (let i = 0; i < 20; i++) expect((await ask(i)).statusCode).toBe(204);
    expect((await ask(99)).statusCode).toBe(429);
    // Another client is unaffected.
    const other = await t.app.inject({
      method: "POST",
      url: "/api/auth/request-code",
      payload: { email: "q@x.io" },
      remoteAddress: "198.51.100.9",
    });
    expect(other.statusCode).toBe(204);
  });
});

describe("Brevo mailer", () => {
  it("posts to Brevo with the verified sender and the HTML body", async () => {
    const { BrevoMailer, parseFrom } = await import("../src/mail/brevo.js");
    const fetchFn = vi.fn(async () => new Response('{"messageId":"1"}', { status: 201 }));
    const mailer = new BrevoMailer("xkeysib-test", "Postbox <me@gmail.com>", fetchFn as unknown as typeof fetch);
    await mailer.send({ to: "a@x.io", subject: "Hi", text: "Hello", html: "<p>Hello</p>" });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect((init.headers as Record<string, string>)["api-key"]).toBe("xkeysib-test");
    expect(JSON.parse(String(init.body))).toEqual({
      sender: { name: "Postbox", email: "me@gmail.com" },
      to: [{ email: "a@x.io" }],
      subject: "Hi",
      htmlContent: "<p>Hello</p>",
    });
    expect(parseFrom("me@gmail.com")).toEqual({ email: "me@gmail.com" });
    expect(parseFrom('"My App" <x@y.z>')).toEqual({ name: "My App", email: "x@y.z" });
  });

  it("is chosen by MAILER=brevo and needs a key", () => {
    expect(() => loadConfig({ ...base, MAILER: "brevo" })).toThrow(/BREVO_API_KEY/);
  });
});

describe("hosting-friendly config", () => {
  it("treats blank settings as unset and uses Render's URL for APP_URL", () => {
    const config = loadConfig({ ...base, MAILER: "", DATABASE_URL: "", RENDER_EXTERNAL_URL: "https://postbox-x.onrender.com" });
    expect(config.MAILER).toBe("console");
    expect(config.DATABASE_URL).toBeUndefined();
    expect(config.APP_URL).toBe("https://postbox-x.onrender.com");
  });
});

describe("reply-to and headers", () => {
  const message: MailMessage = {
    to: "ravi@x.io",
    subject: "s",
    text: "t",
    replyTo: "reply+abc@postbox.dev",
    headers: { "List-Unsubscribe": "<https://postbox.dev/u>" },
  };
  const capture = () => {
    const bodies: any[] = [];
    const fetchFn = async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 200 });
    };
    return { bodies, fetchFn: fetchFn as unknown as typeof fetch };
  };

  it("passes them to Resend and Brevo in each one's format", async () => {
    const resend = capture();
    await new ResendMailer("re_test", "Postbox <hi@postbox.dev>", resend.fetchFn).send(message);
    expect(resend.bodies[0]).toMatchObject({ reply_to: "reply+abc@postbox.dev", headers: message.headers });

    const { BrevoMailer } = await import("../src/mail/brevo.js");
    const brevo = capture();
    await new BrevoMailer("xkeysib", "Postbox <hi@postbox.dev>", brevo.fetchFn).send(message);
    expect(brevo.bodies[0]).toMatchObject({ replyTo: { email: "reply+abc@postbox.dev" }, headers: message.headers });
  });
});
