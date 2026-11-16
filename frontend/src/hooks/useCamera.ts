import { useEffect, useRef, useState } from "react";
import { api, ApiError, errorMessage } from "../services/api";
import { useResource } from "./useResource";
import type { CameraOptions, Detection } from "../types";

const speedKey = "acero.conveyor.speed";
function savedConveyorSpeed() {
  try {
    const speed = Number(localStorage.getItem(speedKey));
    if (Number.isInteger(speed) && speed >= 1 && speed <= 100) return speed;
  } catch { /* El navegador puede bloquear almacenamiento local. */ }
  return 25;
}

export function useCamera(onCapture: (result: Detection) => void) {
  const resource = useResource(api.camera, 1000);
  const [options, setOptions] = useState<CameraOptions>(() => ({
    source: "0",
    backend: "auto",
    width: 640,
    height: 480,
    fps: 30,
    conf: 0.4,
    device: "auto",
    auto_interval_s: 2,
    use_conveyor: false,
    conveyor_speed: savedConveyorSpeed(),
  }));
  const [sources, setSources] = useState([{ value: "0", label: "Cámara 0" }]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const pending = useRef<string | null>(null);
  const lock = useRef(false);
  const attached = useRef(false);
  const lastReceipt = useRef<string | undefined>(undefined);
  useEffect(() => {
    const result = resource.data?.last_inspection;
    if (result?.capture_id && result.capture_id !== lastReceipt.current) {
      lastReceipt.current = result.capture_id;
      onCapture(result);
    }
  }, [resource.data, onCapture]);
  useEffect(() => {
    const state = resource.data;
    if (state?.running && !attached.current) {
      attached.current = true;
      const source =
        state.source_type === "camera" ? state.source || "0" : "demo";
      setSources((previous) =>
        previous.some((s) => s.value === source)
          ? previous
          : [
              ...previous,
              {
                value: source,
                label:
                  source === "demo"
                    ? "Video de demostración"
                    : `Cámara ${source}`,
              },
            ],
      );
      setOptions((o) => ({
        ...o,
        source,
        mode: state.mode || "detector",
        device: state.requested_device,
        conf: state.confidence,
        auto_interval_s: state.auto_interval_s ?? 0,
        use_conveyor: state.use_conveyor ?? false,
        ...state.requested,
      }));
    }
    if (!state?.running) attached.current = false;
  }, [resource.data]);
  async function action(name: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(name);
    setError("");
    setMessage("");
    try {
      await task();
      await resource.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  return {
    ...resource,
    options,
    setOptions,
    sources,
    busy,
    actionError: error,
    message,
    scan: () =>
      action("scan", async () => {
        const found = await api.cameras(options.backend);
        const list = [
          ...found.cameras.map((c) => ({
            value: String(c.index),
            label: `Cámara ${c.index}`,
          })),
          ...(found.demo_available
            ? [{ value: "demo", label: "Video de demostración" }]
            : []),
        ];
        setSources(list);
        if (list.length)
          setOptions((o) => ({
            ...o,
            source: list.some((s) => s.value === o.source)
              ? o.source
              : list[0].value,
          }));
        setMessage(
          list.length
            ? "Fuentes actualizadas. Selecciona una cámara."
            : "No se encontraron cámaras. Revisa la conexión USB y vuelve a buscar.",
        );
      }),
    start: (useConveyor = options.use_conveyor) =>
      action("start", async () => {
        await api.start({ ...options, use_conveyor: useConveyor });
        setOptions((o) => ({ ...o, use_conveyor: useConveyor }));
        if (useConveyor && options.conveyor_speed) {
          try { localStorage.setItem(speedKey, String(options.conveyor_speed)); } catch { /* Opcional. */ }
        }
        setMessage(options.auto_interval_s ? "Iniciando inspección automática. Espera el primer fotograma." : "Iniciando vista previa. Espera el primer fotograma.");
      }),
    stop: () =>
      action("stop", async () => {
        await api.stop();
        setMessage("Captura detenida.");
      }),
    apply: () =>
      action("apply", async () => {
        await api.confidence(options.conf);
        setMessage(`Umbral aplicado: ${Math.round(options.conf * 100)}%.`);
      }),
    capture: () =>
      action("capture", async () => {
        pending.current ||= crypto.randomUUID();
        try {
          const result = await api.capture(pending.current);
          pending.current = null;
          lastReceipt.current = result.capture_id;
          onCapture(result);
          setMessage(
            result.duplicate
              ? "Captura recuperada: ya estaba registrada. No se duplicó la inspección."
              : "Inspección registrada. Imágenes disponibles para descargar.",
          );
        } catch (e) {
          if (e instanceof ApiError && e.status < 500) pending.current = null;
          throw e;
        }
      }),
  };
}
export type CameraController = ReturnType<typeof useCamera>;
