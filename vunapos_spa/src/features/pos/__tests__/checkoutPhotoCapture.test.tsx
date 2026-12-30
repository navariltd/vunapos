// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { CheckoutPhotoCapture } from "../components/CheckoutPhotoCapture";
import { CheckoutAttachmentField } from "../components/CheckoutAttachmentField";
import { getPendingCheckoutUploads } from "../checkoutUploads";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function camera() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const request = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: request } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(480);
  return { stop, stream, request };
}

async function mount(element: React.ReactNode) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(element));
}

function button(text: string) {
  return Array.from(host.querySelectorAll("button")).find(node => node.textContent?.trim() === text)!;
}

function snapshot() {
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: draw } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["photo"], { type: "image/jpeg" })));
  return draw;
}

it("opens a live camera without audio or any upload and releases it on cancel", async () => {
  const { stop, request, stream } = camera();
  const capture = vi.fn(), close = vi.fn();
  await mount(<CheckoutPhotoCapture onCapture={capture} onClose={close}/>);
  expect(request).toHaveBeenCalledWith({ video: { facingMode: { ideal: "environment" } }, audio: false });
  expect(host.querySelector("video")?.srcObject).toBe(stream);
  expect(button("Take photo").disabled).toBe(false);
  await act(async () => button("Cancel").click());
  expect(stop).toHaveBeenCalledTimes(1);
  expect(host.querySelector("video")?.srcObject).toBeNull();
  expect(close).toHaveBeenCalledTimes(1);expect(capture).not.toHaveBeenCalled();
});

it("captures a JPEG only on explicit confirmation and releases the camera", async () => {
  const { stop } = camera();
  const draw = snapshot(), capture = vi.fn();
  await mount(<CheckoutPhotoCapture onCapture={capture} onClose={vi.fn()}/>);
  expect(capture).not.toHaveBeenCalled();
  await act(async () => button("Take photo").click());
  expect(draw).toHaveBeenCalledWith(host.querySelector("video"), 0, 0, 640, 480);
  expect(capture).toHaveBeenCalledTimes(1);
  const file = capture.mock.calls[0][0] as File;
  expect(file.type).toBe("image/jpeg");expect(file.name).toMatch(/^Attachment-\d+\.jpg$/);
  expect(stop).toHaveBeenCalledTimes(1);
});

it("stops a stream that arrives after the camera dialog is unmounted", async () => {
  const { stop, stream, request } = camera();
  let grant!: (value: MediaStream) => void;
  request.mockReturnValue(new Promise(resolve => { grant = resolve; }));
  const capture = vi.fn();
  await mount(<CheckoutPhotoCapture onCapture={capture} onClose={vi.fn()}/>);
  await act(async () => root!.unmount());root = undefined;
  await act(async () => grant(stream));
  expect(stop).toHaveBeenCalledTimes(1);expect(capture).not.toHaveBeenCalled();
});

it("releases an active stream on unmount", async () => {
  const { stop } = camera();
  await mount(<CheckoutPhotoCapture onCapture={vi.fn()} onClose={vi.fn()}/>);
  await act(async () => root!.unmount());root = undefined;
  expect(stop).toHaveBeenCalledTimes(1);
});

it.each([
  ["NotAllowedError", "Camera permission was denied"],
  ["NotFoundError", "No camera was found"],
  ["NotReadableError", "The camera could not be opened"],
])("shows an actionable %s error without uploading", async (name, message) => {
  const { request } = camera();request.mockRejectedValue(new DOMException("Camera error", name));
  const capture = vi.fn();
  await mount(<CheckoutPhotoCapture onCapture={capture} onClose={vi.fn()}/>);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(message);
  expect(button("Take photo").disabled).toBe(true);
  expect(capture).not.toHaveBeenCalled();
});

it("explains unavailable camera access instead of opening a file picker", async () => {
  vi.stubGlobal("navigator", {});
  await mount(<CheckoutPhotoCapture onCapture={vi.fn()} onClose={vi.fn()}/>);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("HTTPS or localhost");
  expect(button("Take photo").disabled).toBe(true);
});

it("keeps the old attachment until a captured photo is privately uploaded", async () => {
  const { stop } = camera();snapshot();
  const change = vi.fn();
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ message: { data: { csrf_token: "csrf" } } }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { file_url: "/private/files/photo.jpg" } }) });
  vi.stubGlobal("fetch", fetcher);
  await mount(<CheckoutAttachmentField profile="Till" value="/private/files/original.pdf" onChange={change}
    field={{ doctype: "Sales Order", fieldname: "lpo", fieldtype: "Attach", label: "LPO attachment", required: false }}/>);
  await act(async () => button("Replace file").click());
  await act(async () => button("Take photo").click());
  expect(fetcher).not.toHaveBeenCalled();expect(change).not.toHaveBeenCalled();
  expect(host.textContent).toContain("original.pdf");
  await act(async () => button("Take photo").click());
  expect(change).toHaveBeenCalledWith("/private/files/photo.jpg");
  expect(fetcher.mock.calls.map(call => call[0])).toEqual([
    "/api/method/vunapos.api.auth.get_csrf_token", "/api/method/vunapos.api.checkout_attachments.upload",
  ]);
  const body = fetcher.mock.calls[1][1].body as FormData;
  expect((body.get("file") as File).type).toBe("image/jpeg");
  expect(body.get("docname")).toBeNull();
  expect(getPendingCheckoutUploads()).toBe(0);expect(stop).toHaveBeenCalledTimes(1);
});
