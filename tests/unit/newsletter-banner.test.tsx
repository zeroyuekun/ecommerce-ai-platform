import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { subscribeMock } = vi.hoisted(() => ({ subscribeMock: vi.fn() }));
vi.mock("@/lib/actions/newsletter", () => ({
  subscribeNewsletter: subscribeMock,
}));

import { NewsletterBanner } from "@/components/app/NewsletterBanner";

function submit(email: string) {
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: email },
  });
  fireEvent.click(screen.getByRole("button", { name: "Claim Offer" }));
}

beforeEach(() => {
  subscribeMock.mockReset();
});

describe("NewsletterBanner", () => {
  it("labels the email field for assistive technology", () => {
    render(<NewsletterBanner />);
    expect(screen.getByLabelText("Email address")).toHaveAttribute(
      "autocomplete",
      "email",
    );
  });

  it("keeps the form after an error so the visitor can retry, and announces it", async () => {
    subscribeMock.mockResolvedValue({
      success: false,
      message: "Too many attempts. Please try again in a minute.",
    });
    render(<NewsletterBanner />);
    submit("a@b.co");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Too many attempts"),
    );
    expect(screen.getByRole("button", { name: "Claim Offer" })).toBeTruthy();
  });

  it("replaces the form with the announced code on success", async () => {
    subscribeMock.mockResolvedValue({
      success: true,
      message: "You're in! Use code WELCOME15 for 15% off your first order.",
    });
    render(<NewsletterBanner />);
    submit("a@b.co");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("WELCOME15"),
    );
    expect(screen.queryByRole("button", { name: "Claim Offer" })).toBeNull();
  });
});
