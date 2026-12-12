// What this browser can do. The flasher needs WebUSB on a computer.
export const hasWebUsb = typeof navigator !== "undefined" && "usb" in navigator;
export const isMobile = typeof navigator !== "undefined" &&
  (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(navigator.userAgent) ||
   // iPadOS reports itself as a Mac
   (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
