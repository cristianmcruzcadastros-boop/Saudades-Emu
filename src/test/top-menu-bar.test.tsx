import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TopMenuBar } from "@/components/nexo/TopMenuBar";

vi.mock("@/lib/emulator-manager", () => ({
  useEmulatorManager: () => ({
    updatableCount: 0,
  }),
}));

vi.mock("@/components/nexo/Logo", () => ({
  Logo: () => <span data-testid="logo">SAUDADES</span>,
}));

describe("TopMenuBar", () => {
  it("renders the Pesquisar action alongside top navigation items, keeps Clock+Logo on the right, and omits Voltar when onBack is absent", () => {
    const onSelectIndex = vi.fn();
    const onOpenModal = vi.fn();

    render(
      <TopMenuBar
        focused={false}
        activeIndex={0}
        openModal={null}
        onSelectIndex={onSelectIndex}
        onOpenModal={onOpenModal}
      />,
    );

    expect(screen.queryByRole("button", { name: /Voltar/i })).not.toBeInTheDocument();
    const logo = screen.getByTestId("logo");
    expect(logo).toBeInTheDocument();

    const searchBtn = screen.getByRole("button", { name: "Pesquisar" });
    expect(searchBtn).toBeInTheDocument();
    expect(searchBtn.className).toContain("clamp(");
    const nav = searchBtn.closest("nav");
    expect(nav).not.toBeNull();
    expect(nav?.className).toContain("md:flex-nowrap");
    expect(nav?.className).toContain("lg:justify-self-center");
    expect(nav?.className).toContain("clamp(");
    const header = nav?.closest("header");
    expect(header?.className).toContain("lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
    expect(header?.querySelector("time")).toBeNull();
    expect(screen.getByRole("button", { name: "Configurações" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Histórico" })).toBeInTheDocument();

    fireEvent.click(searchBtn);
    expect(onSelectIndex).toHaveBeenCalled();
    expect(onOpenModal).toHaveBeenCalledWith("search");
  });

  it("renders the stylized Voltar button on the top-left when onBack is provided", () => {
    const onBack = vi.fn();

    render(
      <TopMenuBar
        focused={false}
        activeIndex={0}
        openModal={null}
        onSelectIndex={vi.fn()}
        onOpenModal={vi.fn()}
        onBack={onBack}
        backLabel="Voltar para categorias"
      />,
    );

    const backBtn = screen.getByRole("button", { name: "Voltar para categorias" });
    expect(backBtn).toBeInTheDocument();
    fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
