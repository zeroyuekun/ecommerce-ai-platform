// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));
vi.mock("nodemailer", () => ({
  default: { createTransport: mocks.createTransport },
}));

import { sendEmail } from "@/lib/server/email";

const message = {
  to: "a@b.test",
  subject: "Welcome",
  text: "hi",
  html: "<p>hi</p>",
  unsubscribeUrl: "https://shop.test/api/newsletter/unsubscribe?t=1",
};

beforeEach(() => {
  mocks.sendMail.mockReset().mockResolvedValue({ messageId: "m1" });
  mocks.createTransport
    .mockReset()
    .mockReturnValue({ sendMail: mocks.sendMail });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendEmail", () => {
  it("logs instead of sending when Gmail is not configured", async () => {
    vi.stubEnv("GMAIL_USER", "");
    vi.stubEnv("GMAIL_APP_PASSWORD", "");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await sendEmail(message)).toEqual({ delivered: false });
    expect(mocks.createTransport).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(" ")).toContain("Welcome");
  });

  it("sends through Gmail with a List-Unsubscribe header when configured", async () => {
    vi.stubEnv("GMAIL_USER", "shop@gmail.com");
    vi.stubEnv("GMAIL_APP_PASSWORD", "abcd efgh ijkl mnop");
    expect(await sendEmail(message)).toEqual({ delivered: true });
    expect(mocks.createTransport).toHaveBeenCalledWith({
      service: "gmail",
      auth: { user: "shop@gmail.com", pass: "abcd efgh ijkl mnop" },
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    });
    const sent = mocks.sendMail.mock.calls[0][0];
    expect(sent).toMatchObject({
      from: '"Kozy." <shop@gmail.com>',
      to: "a@b.test",
      subject: "Welcome",
      list: {
        unsubscribe: { url: message.unsubscribeUrl, comment: "Unsubscribe" },
      },
    });
    expect(sent.headers).toEqual({
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });
});
