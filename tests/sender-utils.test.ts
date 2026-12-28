import { hasSeparateEmail, parseSenderDisplay } from "@/components/inbox/sender-utils";
import { describe, expect, it } from "vitest";

describe("parseSenderDisplay", () => {
  it.each([
    ['"Netflix" <info@netflix.example>', "Netflix", "info@netflix.example", "N"],
    ["GitHub Support <noreply@github.example>", "GitHub Support", "noreply@github.example", "G"],
    ['"Doe, Jane" <jane@example.com>', "Doe, Jane", "jane@example.com", "D"],
    ["\"'Jane via List'\" <list@example.com>", "Jane via List", "list@example.com", "J"],
    ['"Jane \\"JD\\" Doe" <jane@example.com>', 'Jane "JD" Doe', "jane@example.com", "J"],
    ["<user@example.com>", "user@example.com", "user@example.com", "U"],
    ['"" <user@example.com>', "user@example.com", "user@example.com", "U"],
    ["user@example.com", "user@example.com", "user@example.com", "U"],
    ["  Spaced   Name  < user@example.com > ", "Spaced Name", "user@example.com", "S"],
    ["élan <e@example.com>", "élan", "e@example.com", "É"],
    ["🎬 Movies <m@example.com>", "🎬 Movies", "m@example.com", "M"],
    ["*** <9lives@example.com>", "***", "9lives@example.com", "9"],
  ])("parses %s", (sender, name, email, initial) => {
    expect(parseSenderDisplay(sender, null)).toEqual({ name, email, initial });
  });

  it.each([
    ["Just A Name", "Just A Name", "J"],
    ["Name <>", "Name", "N"],
    ["Name <not an address>", "Name <not an address>", "N"],
    ["Name <user@example.com", "Name <user@example.com", "N"],
    ["***", "***", "?"],
    ['"', '"', "?"],
  ])("keeps malformed value %s readable without inventing an address", (sender, name, initial) => {
    expect(parseSenderDisplay(sender, "bounce@example.com")).toEqual({
      name,
      email: null,
      initial,
    });
  });

  it("falls back to the envelope address, then to an unknown sender", () => {
    for (const empty of [null, "", "   "]) {
      expect(parseSenderDisplay(empty, "bounce@example.com")).toEqual({
        name: "bounce@example.com",
        email: "bounce@example.com",
        initial: "B",
      });
      for (const envelope of [null, "", "<>"]) {
        expect(parseSenderDisplay(empty, envelope)).toEqual({
          name: "Unknown sender",
          email: null,
          initial: "?",
        });
      }
    }
  });

  it("reports the real address when the display name imitates another one", () => {
    const spoofed = parseSenderDisplay("PayPal <service@paypal.example> <evil@bad.example>", null);
    expect(spoofed.email).toBe("evil@bad.example");
    expect(hasSeparateEmail(spoofed)).toBe(true);

    const nameIsAddress = parseSenderDisplay("service@paypal.example <evil@bad.example>", null);
    expect(nameIsAddress.email).toBe("evil@bad.example");
    expect(hasSeparateEmail(nameIsAddress)).toBe(true);
  });

  it("removes control and text-direction characters but leaves markup as inert text", () => {
    expect(parseSenderDisplay("Pay\u202elap\u0000 <a@example.com>", null).name).toBe("Paylap");
    expect(parseSenderDisplay("Pay\r\n\tPal <a@example.com>", null).name).toBe("Pay Pal");
    expect(parseSenderDisplay("<img src=x onerror=alert(1)> <a@example.com>", null)).toMatchObject({
      name: "<img src=x onerror=alert(1)>",
      email: "a@example.com",
    });
  });

  it("does not ask for the address twice when it is already the name", () => {
    expect(hasSeparateEmail(parseSenderDisplay("User@Example.com <user@example.com>", null))).toBe(
      false,
    );
    expect(hasSeparateEmail(parseSenderDisplay("Just A Name", null))).toBe(false);
  });
});
