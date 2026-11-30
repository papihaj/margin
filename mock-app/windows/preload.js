const { contextBridge, ipcRenderer } = require("electron");

let down = false;
let holding = false;
const send = (message) => ipcRenderer.send("learn", message);
const release = () => {
  down = false;
  if (!holding) return;
  holding = false;
  send({ cmd: "release" });
};

addEventListener("pointerdown", (event) => { if (event.button === 0) down = true; }, true);
addEventListener("pointerup", (event) => { if (event.button === 0) release(); }, true);
addEventListener("pointercancel", release, true);
addEventListener("pointermove", (event) => { if (!(event.buttons & 1)) release(); }, true);

contextBridge.exposeInMainWorld("webkit", {
  messageHandlers: {
    learn: {
      postMessage: (message) => {
        if (message?.cmd === "drag" || message?.cmd === "resize") {
          if (!down) return;
          holding = true;
        }
        send(message);
      },
    },
  },
});
