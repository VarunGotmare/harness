// Raw Input keyboard activity for the modifier-key workers (Windows only).
const HWND_MESSAGE = -3n;
const RIDEV_INPUTSINK = 0x100;
const WM_INPUT = 0x00ff;
const PM_REMOVE = 1;
const RID_INPUT = 0x10000003;
const RIM_TYPEKEYBOARD = 1;
const RI_KEY_BREAK = 1;
// x64/arm64 layouts: MSG is 48 bytes (lParam at 24), RAWINPUTHEADER is 24, RAWKEYBOARD follows it.
const MSG_SIZE = 48;
const RAW_INPUT_HEADER_SIZE = 24;

// Raw Input queues every key event, so a keystroke between two polls is still seen.
/** Drains keyboard input since the last call; true when a non-modifier key went down. */
export async function openKeyboardActivity(
  modifierVirtualKeys: ReadonlySet<number>,
): Promise<() => boolean> {
  const { DataType, load, open } = await import("ffi-rs");
  const library = "t3-user32-raw-input";
  open({ library, path: "user32.dll" });
  const className = Buffer.from("STATIC\0", "utf16le");
  const window = load({
    library,
    funcName: "CreateWindowExW",
    retType: DataType.BigInt,
    paramsType: [
      DataType.U32,
      DataType.U8Array,
      DataType.BigInt,
      DataType.U32,
      DataType.I32,
      DataType.I32,
      DataType.I32,
      DataType.I32,
      DataType.BigInt,
      DataType.BigInt,
      DataType.BigInt,
      DataType.BigInt,
    ],
    paramsValue: [0, className, 0n, 0, 0, 0, 0, 0, HWND_MESSAGE, 0n, 0n, 0n],
  }) as bigint;
  if (window === 0n) throw new Error("CreateWindowExW failed");
  const device = Buffer.alloc(16);
  device.writeUInt16LE(0x01, 0);
  device.writeUInt16LE(0x06, 2);
  device.writeUInt32LE(RIDEV_INPUTSINK, 4);
  device.writeBigUInt64LE(window, 8);
  const registered = load({
    library,
    funcName: "RegisterRawInputDevices",
    retType: DataType.Boolean,
    paramsType: [DataType.U8Array, DataType.U32, DataType.U32],
    paramsValue: [device, 1, device.byteLength],
  });
  if (!registered) throw new Error("RegisterRawInputDevices failed");

  const message = Buffer.alloc(MSG_SIZE);
  const input = Buffer.alloc(64);
  const inputSize = Buffer.alloc(4);
  return () => {
    let typed = false;
    while (
      load({
        library,
        funcName: "PeekMessageW",
        retType: DataType.Boolean,
        paramsType: [DataType.U8Array, DataType.BigInt, DataType.U32, DataType.U32, DataType.U32],
        paramsValue: [message, window, WM_INPUT, WM_INPUT, PM_REMOVE],
      })
    ) {
      inputSize.writeUInt32LE(input.byteLength, 0);
      const read = load({
        library,
        funcName: "GetRawInputData",
        retType: DataType.U32,
        paramsType: [
          DataType.BigInt,
          DataType.U32,
          DataType.U8Array,
          DataType.U8Array,
          DataType.U32,
        ],
        paramsValue: [
          message.readBigUInt64LE(24),
          RID_INPUT,
          input,
          inputSize,
          RAW_INPUT_HEADER_SIZE,
        ],
      });
      if (read === 0xffffffff || input.readUInt32LE(0) !== RIM_TYPEKEYBOARD) continue;
      const flags = input.readUInt16LE(RAW_INPUT_HEADER_SIZE + 2);
      const virtualKey = input.readUInt16LE(RAW_INPUT_HEADER_SIZE + 6);
      if ((flags & RI_KEY_BREAK) === 0 && !modifierVirtualKeys.has(virtualKey)) typed = true;
    }
    return typed;
  };
}
