import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { ApiModel } from "@src/pages/background/modelRegistry";

export const AvailableModels = () => {
  const [models, setModels] = useState<ApiModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refreshModels = useCallback(() => {
    setLoading(true);
    setError("");
    chrome.runtime.sendMessage({ type: "get_models" }, (response) => {
      setLoading(false);
      if (chrome.runtime.lastError) {
        setError(chrome.runtime.lastError.message ?? "Could not load models.");
      } else if (response?.type === "set_models") {
        setModels(response.content ?? []);
        setError(response.error ?? "");
      }
    });
  }, []);

  useEffect(() => {
    const handleMessage = (message: any) => {
      if (message.type === "set_models") {
        setModels(message.content ?? []);
        setError(message.error ?? "");
      }
    };

    chrome.runtime.onMessage.addListener(handleMessage);
    refreshModels();
    return () => chrome.runtime.onMessage.removeListener(handleMessage);
  }, [refreshModels]);

  return (
    <section className="bg-white shadow-sm mt-6 p-6 border border-gray-200 rounded-lg">
      <div className="flex justify-between items-center gap-4 mb-2">
        <h2 className="font-semibold text-gray-900 text-xl">Available API models</h2>
        <button
          onClick={refreshModels}
          disabled={loading}
          className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-blue-700 hover:bg-blue-50 disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>
      <p className="text-gray-600 text-sm mb-4">
        Use an ID below as the `model` value in your API request. These IDs route requests to a provider; they do not change the model selected inside its website.
      </p>
      {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
      {models.length ? (
        <ul className="divide-y divide-gray-100">
          {models.map((model) => (
            <li key={model.id} className="flex justify-between items-center gap-4 py-2">
              <code className="text-sm text-gray-900 break-all">{model.id}</code>
              <span className="text-xs text-gray-500 shrink-0">{model.owned_by}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-gray-500 text-sm">
          {loading ? "Loading models…" : "No models registered yet. Connect to ApiBeam and refresh."}
        </p>
      )}
    </section>
  );
};