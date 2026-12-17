// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MobileFieldLabel } from "../../../components/ui/MobileFieldLabel";

describe("mobile field labels", () => {
  it("keeps a persistent associated label and preserves input constraints", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <MobileFieldLabel label="Reference" className="block text-sm">
        <input required disabled defaultValue="ABC123" />
      </MobileFieldLabel>,
    );
    const input = container.querySelector("input")!;
    expect(input.labels?.[0].textContent?.trim()).toBe("Reference");
    expect(input.required).toBe(true);
    expect(input.disabled).toBe(true);
    expect(input.value).toBe("ABC123");
    const label = container.querySelector("span")!;
    expect(label.className).toContain("max-md:absolute");
    expect(label.className.split(" ")).not.toContain("absolute");
  });
});
