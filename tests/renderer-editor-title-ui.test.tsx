// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EditorPage } from "../src/renderer/src/components/EditorPage";
import { TagField } from "../src/renderer/src/components/TagField";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";

const t: Translator = (key) => en[key] ?? key;

afterEach(cleanup);

describe("editor page title", () => {
  it("renders a static heading without a contenteditable name control", () => {
    render(
      <EditorPage
        backActionLabel="Back"
        backLabel="Back to list"
        description="Edit this item"
        isSaving={false}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
        saveIcon={null}
        saveLabel="Save"
        title="Edit item"
      >
        <div>Editor content</div>
      </EditorPage>
    );

    expect(screen.getByRole("heading", { level: 1, name: "Edit item" })).toBeTruthy();
    expect(document.querySelector("[contenteditable]")).toBeNull();
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])("saves a tag still being typed with the save shortcut (%o)", (modifier) => {
    const onSave = vi.fn();
    function Editor() {
      const [tags, setTags] = useState<string[]>(["Tank"]);
      return (
        <EditorPage
          backActionLabel="Back"
          backLabel="Back to list"
          description="Edit this item"
          isSaving={false}
          onCancel={vi.fn()}
          onSubmit={(event) => { event.preventDefault(); onSave(tags); }}
          saveIcon={null}
          saveLabel="Save"
          title="Edit item"
        >
          <TagField description="" disabled={false} id="tags" suggestions={[]} t={t} tags={tags} onChange={setTags} />
        </EditorPage>
      );
    }
    render(<Editor />);
    const input = screen.getByLabelText(en["tags.label"], { selector: "input" });
    input.focus();
    fireEvent.change(input, { target: { value: "Healer" } });
    fireEvent.keyDown(input, { key: "s", ...modifier });
    expect(onSave).toHaveBeenCalledExactlyOnceWith(["Tank", "Healer"]);
  });

  it("leaves only on an Escape that no open layer or IME composition consumed", () => {
    const onCancel = vi.fn();
    render(
      <EditorPage
        backActionLabel="Back"
        backLabel="Back to list"
        description="Edit this item"
        isSaving={false}
        onCancel={onCancel}
        onSubmit={vi.fn()}
        saveIcon={null}
        saveLabel="Save"
        title="Edit item"
      >
        <button type="button">Open list</button>
      </EditorPage>
    );
    const control = screen.getByRole("button", { name: "Open list" });
    const consume = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener("keydown", consume, { capture: true });
    fireEvent.keyDown(control, { key: "Escape" });
    document.removeEventListener("keydown", consume, { capture: true });
    fireEvent.keyDown(control, { key: "Escape", isComposing: true });
    fireEvent.keyDown(control, { key: "Escape", keyCode: 229 });
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.keyDown(control, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
