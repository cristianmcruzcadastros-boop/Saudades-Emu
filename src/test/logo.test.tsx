import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Logo } from "@/components/nexo/Logo";

// Minimal test ensuring Logo renders the SAUDADES official image wordmark with fluid clamp sizing.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    children,
    ...rest
  }: {
    to: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

describe("SAUDADES Logo", () => {
  it("renders the official SDDS full image with fluid compact clamp height by default", () => {
    render(<Logo />);
    const link = screen.getByRole("link", { name: /SAUDADES/i });
    expect(link).toHaveAttribute("href", "/");
    expect(link).toHaveAttribute("data-logo-variant", "full");
    const img = screen.getByAltText("SAUDADES");
    expect(img.tagName).toBe("IMG");
    expect(img.getAttribute("src")).toContain("sdds-logo");
    expect(img).toHaveAttribute("data-logo-variant", "full");
    expect(img.className).toContain("w-auto");
    expect(img.className).toContain("clamp(");
    expect(img.className).toContain("120px");
  });

  it("scales proportionally larger in hero mode for the Home header", () => {
    render(<Logo size="hero" />);
    const img = screen.getByAltText("SAUDADES");
    expect(img.className).toContain("clamp(");
    expect(img.className).toContain("132px");
  });

  it("renders the reduced S monogram when variant='mark' is used for console screens", () => {
    render(<Logo variant="mark" size="compact" />);
    const link = screen.getByRole("link", { name: /SAUDADES/i });
    expect(link).toHaveAttribute("data-logo-variant", "mark");
    const img = screen.getByAltText("SAUDADES");
    expect(img.getAttribute("src")).toContain("sdds-mark");
    expect(img).toHaveAttribute("data-logo-variant", "mark");
    expect(img.className).toContain("clamp(");
    expect(img.className).toContain("170px");
  });
});
