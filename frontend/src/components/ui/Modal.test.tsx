import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Modal } from "./Modal";

describe("Modal", () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("блокирует прокрутку страницы и ставит фокус в поле, а не на крестик", () => {
    render(
      <Modal title="Отклонить заявку" onClose={() => undefined}>
        <label>
          Комментарий
          <textarea aria-label="Комментарий" />
        </label>
      </Modal>,
    );

    expect(document.body).toHaveStyle({ overflow: "hidden" });
    expect(screen.getByLabelText("Комментарий")).toHaveFocus();
  });

  it("возвращает прокрутку страницы после закрытия", () => {
    render(
      <Modal title="Окно" onClose={() => undefined}>
        <p>Текст</p>
      </Modal>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    cleanup();
    expect(document.body.style.overflow).toBe("");
  });
});
