import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import {
  buildClientResponsePayload,
  buildRegisterModelsPayload,
  getProviderForRequest,
  normalizeModelsResponse,
  providerModels,
} from "./modelRegistry";
import type { ApiModel, Provider } from "./modelRegistry";
import { KeyedRequestQueue } from "./providerRequestQueue";
export type { Provider } from "./modelRegistry";

// Default API base URL; can be overridden via chrome.storage "apiBaseUrl"
export const DEFAULT_API_BASE_URL = "https://apibeam.bitsmall.in/";
const chatgptBaseUrl = "https://chatgpt.com";
const claudeBaseUrl = "https://claude.ai/new";
const zaiBaseUrl = "https://chat.z.ai";
const deepseekBaseUrl = "https://chat.deepseek.com";
const googleBaseUrl = "https://www.google.com/ai";

// Helper function to build provider URL with query params for temporary chat
const buildProviderUrl = (provider: Provider, useTemporaryChat: boolean): string => {
  if (provider === 'claude') {
    const url = claudeBaseUrl;
    return useTemporaryChat ? `${url}?incognito=` : url;
  } else if (provider === 'google') {
    return googleBaseUrl;
  } else if (provider === 'deepseek') {
    return deepseekBaseUrl;
  } else {
    const url = provider === 'zai' ? zaiBaseUrl : chatgptBaseUrl;
    return useTemporaryChat ? `${url}?temporary-chat=true` : url;
  }
};

export type SettingsSchema = {
  language: string;
  method: string;
  roomId: string;
  useTemporaryChat?: boolean;
};

let socketConnectionStatus: {
  status: "pending" | "connected" | "failed" | "disconnected";
  errorMessage?: string;
} = {
  status: "disconnected",
  errorMessage: undefined,
};

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    chrome.tabs.create({
      url: chrome.runtime.getURL("src/pages/settings/index.html"),
    });
  }
});

const createNewRoom = () => {
  const roomId =
    Math.random().toString(36).substring(2, 15) +
    Math.random().toString(36).substring(2, 15);
  chrome.storage.local.set({ roomId: roomId }, function () {
    return roomId;
  });
  return roomId;
};

const getRoomId = (): Promise<string> => {
  return new Promise<string>((res) => {
    chrome.storage.local.get("roomId", function (settings) {
      let roomId;
      if (settings?.roomId) {
        roomId = settings.roomId;
      } else {
        roomId = createNewRoom();
      }
      res(roomId);
    });
  });
};

const getApiBaseUrl = async (): Promise<string> => {
  return new Promise((resolve) => {
    chrome.storage.local.get(["apiBaseUrl"], (result) => {
      const stored = result.apiBaseUrl as string;
      resolve(stored ? stored : DEFAULT_API_BASE_URL);
    });
  });
};

const getProvider = async (): Promise<Provider> => {
  return new Promise((resolve) => {
    chrome.storage.local.get(["provider"], (result) => {
      resolve((result.provider as Provider) || "chatgpt");
    });
  });
};

const getProviderUrl = async (): Promise<string> => {
  const provider = await getProvider();
  const useTemporaryChat = await getUseTemporaryChat();
  return buildProviderUrl(provider, useTemporaryChat);
};

const getUseTemporaryChat = async (): Promise<boolean> => {
  return new Promise((resolve) => {
    chrome.storage.local.get(["settings"], (result) => {
      const settings = result.settings as any;
      resolve(settings?.useTemporaryChat || false);
    });
  });
};

const getConnectUrl = async () => {
  const roomId = await getRoomId();
  const base = await getApiBaseUrl();
  return `${base.replace(/\/+$/, "")}/app/${roomId}`;
};

getRoomId();

const providerTabIds = new Map<string, number>();
const providerRequestQueues = new KeyedRequestQueue<string>();
const pendingProviderResponses = new Map<unknown, () => void>();
const activeProviderRequestIds = new Set<unknown>();
const providerResponseTimeout = 300000;
let socket: Socket | undefined;

const fetchRoomModels = async (): Promise<ApiModel[]> => {
  const [base, roomId] = await Promise.all([getApiBaseUrl(), getRoomId()]);
  const response = await fetch(`${base.replace(/\/+$/, "")}/app/${roomId}/v1/models`);
  if (!response.ok) throw new Error(`Could not load models (HTTP ${response.status}).`);
  return normalizeModelsResponse(await response.json());
};

const broadcastModels = (models: ApiModel[]) => {
  chrome.runtime.sendMessage(
    { type: "set_models", content: models },
    () => chrome.runtime.lastError
  );
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      if (tab.id) {
        chrome.tabs.sendMessage(
          tab.id,
          { type: "set_models", content: models },
          () => chrome.runtime.lastError
        );
      }
    });
  });
};

const emitClientResponse = async (requestId: unknown, message: unknown) => {
  const roomId = await getRoomId();
  const payload = buildClientResponsePayload(roomId, requestId, message);
  socket?.emit("clientResponse", payload);
};

const waitForProviderResponse = (requestId: unknown): Promise<void> =>
  new Promise((resolve) => {
    const timeout = setTimeout(() => {
      pendingProviderResponses.delete(requestId);
      activeProviderRequestIds.delete(requestId);
      void emitClientResponse(requestId, {
        error: { message: "Timed out waiting for the provider response." },
      });
      resolve();
    }, providerResponseTimeout);

    pendingProviderResponses.set(requestId, () => {
      clearTimeout(timeout);
      pendingProviderResponses.delete(requestId);
      resolve();
    });
  });

const completeProviderResponse = (requestId: unknown) => {
  pendingProviderResponses.get(requestId)?.();
  activeProviderRequestIds.delete(requestId);
};

const registerAvailableModels = (activeSocket: Socket, roomId: string) => {
  for (const provider of Object.keys(providerModels) as Provider[]) {
    activeSocket.emit("registerModels", buildRegisterModelsPayload(roomId, provider));
  }
};

const broadcastConnectionStatus = () => {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      if (tab.id) {
        chrome.tabs.sendMessage(
          tab.id,
          {
            type: "get_connection_status",
            content: socketConnectionStatus,
          },
          () => chrome.runtime.lastError // Ignore errors for tabs that don't listen
        );
      }
    });
  });
};

async function connectWS() {
  try {
    socketConnectionStatus.errorMessage = "";
    socketConnectionStatus.status = "pending";
    broadcastConnectionStatus();
    socket = io(await getApiBaseUrl(), {
      transports: ["websocket"], // IMPORTANT for stability
      reconnection: true,
      reconnectionAttempts: 3,
    });

    socket.on("connect", async () => {
      const activeSocket = socket;
      if (!activeSocket) return;
      try {
        const roomId = await getRoomId();
        const base = await getApiBaseUrl();
        const response = await fetch(
          `${base.replace(/\/+$/, "")}/connect/${roomId}?socketId=${activeSocket.id}`
        );
        if (!response.ok) throw new Error(`Could not join ApiBeam room (HTTP ${response.status}).`);
        if (activeSocket !== socket) return;

        socketConnectionStatus.status = "connected";
        socketConnectionStatus.errorMessage = "";
        broadcastConnectionStatus();
        registerAvailableModels(activeSocket, roomId);
      } catch (error) {
        handleErrorOnConnect(error);
      }
    });

    socket.on("modelsRegistered", async (registration) => {
      const roomId = await getRoomId();
      if (registration?.roomId && registration.roomId !== roomId) return;
      try {
        broadcastModels(await fetchRoomModels());
      } catch (error) {
        console.warn("[BG] Could not refresh registered models:", error);
      }
    });

    socket.on("disconnect", () => {
      disconnectWS();
      console.log("[BG] Disconnected");
    });

    socket.on("connect_error", (err) => handleErrorOnConnect(err));
    socket.on("connect_failed", (err) => handleErrorOnConnect(err));

    socket.on("serverMessage", async (message) => {
      const request = message && typeof message === "object" ? message : {};
      const requestId = request.requestId;

      try {
        const provider = getProviderForRequest(request, await getProvider());
        if (!provider) {
          await emitClientResponse(requestId, {
            error: { message: `No provider is registered for model "${String(request.model)}".` },
          });
          return;
        }

        const useTemporaryChat = await getUseTemporaryChat();
        if (requestId !== undefined && requestId !== null && requestId !== "") {
          if (activeProviderRequestIds.has(requestId)) {
            await emitClientResponse(requestId, {
              error: { message: "A request with this requestId is already in progress." },
            });
            return;
          }
          activeProviderRequestIds.add(requestId);
        }
        const providerUrl = buildProviderUrl(provider, useTemporaryChat);
        const requestKey = typeof request.model === "string" ? request.model : `provider:${provider}`;

        void providerRequestQueues.enqueue(requestKey, async () => {
          if (requestId === undefined || requestId === null || requestId === "") {
            await emitClientResponse(requestId, {
              error: { message: "The backend request is missing a requestId." },
            });
            return;
          }
          const responsePromise = waitForProviderResponse(requestId);
          let settled = false;
          const sendErrorResponse = async (errorMessage: string) => {
            if (settled || !pendingProviderResponses.has(requestId)) return;
            settled = true;
            await emitClientResponse(requestId, { error: { message: errorMessage } });
            completeProviderResponse(requestId);
          };

          const sendMessageToTabWithRetry = async (id: number, retries = 3, delay = 2000) => {
            try {
              const tab = await chrome.tabs.get(id);
              if (tab.url && new URL(tab.url).origin !== new URL(providerUrl).origin) {
                providerTabIds.delete(requestKey);
                openProviderTab();
                return;
              }

              chrome.tabs.sendMessage(id, {
                type: "ask_question",
                content: request,
                provider,
                requestId,
                useTemporaryChat,
              }, () => {
                const errorMessage = chrome.runtime.lastError?.message;
                if (!errorMessage) return;
                if (retries > 0 && errorMessage.includes("Receiving end does not exist")) {
                  setTimeout(() => {
                    void sendMessageToTabWithRetry(id, retries - 1, delay);
                  }, delay);
                } else {
                  void sendErrorResponse(errorMessage);
                }
              });
            } catch {
              providerTabIds.delete(requestKey);
              openProviderTab();
            }
          };

          const openProviderTab = () => {
            chrome.tabs.create({ url: providerUrl, active: true }, (newTab) => {
              if (!newTab?.id) {
                void sendErrorResponse(`Could not open the ${provider} provider tab.`);
                return;
              }
              providerTabIds.set(requestKey, newTab.id);
              setTimeout(() => void sendMessageToTabWithRetry(newTab.id!, 3), 5000);
            });
          };

          const existingTabId = providerTabIds.get(requestKey);
          if (existingTabId) {
            await sendMessageToTabWithRetry(existingTabId);
          } else {
            openProviderTab();
          }

          await responsePromise;
        }).catch(async (error) => {
          const errorMessage = error instanceof Error ? error.message : String(error);
          await emitClientResponse(requestId, { error: { message: errorMessage } });
          completeProviderResponse(requestId);
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        await emitClientResponse(requestId, { error: { message: errorMessage } });
        completeProviderResponse(requestId);
      }
    });
  } catch (e: any) {
    console.log("Catch error ", e);
    handleErrorOnConnect(e);
  }
}

const disconnectWS = () => {
  console.log("disconnectWS")
  socket?.disconnect();
  socket = undefined;
  socketConnectionStatus.status = "disconnected";
  socketConnectionStatus.errorMessage = undefined;
  broadcastConnectionStatus();
};

const handleErrorOnConnect = (err: any) => {
  console.log("handleErrorOnConnect ", err);
  socketConnectionStatus.status = "disconnected";
  socketConnectionStatus.errorMessage = err.message;
  broadcastConnectionStatus();
};

type AgentMessage = {
  type: string;
  content?: any;
  requestId?: unknown;
};

chrome.runtime.onMessage.addListener(
  async (msg: AgentMessage, _sender, sendResponse) => {
    const tabId = _sender.tab?.id;
    if (msg.type === "question_answer") {
      const roomId = await getRoomId();
      console.log(
        "[BG] question_answer received. roomId:",
        roomId,
        "socket connected:",
        socket?.connected,
        "content:",
        JSON.stringify(msg.content)?.substring(0, 300)
      );
      const payload = buildClientResponsePayload(roomId, msg.requestId, msg.content);
      socket?.emit("clientResponse", payload);
      completeProviderResponse(msg.requestId);
      console.log(
        "[BG] clientResponse emitted:",
        JSON.stringify(payload)?.substring(0, 300)
      );
    } else if (msg.type === "set_settings") {
      chrome.storage.local.set({ settings: msg.content }, function () {});
    } else if (msg.type === "get_settings") {
      if (tabId) {
        chrome.storage.local.get("settings", function (result) {
          chrome.tabs.sendMessage(tabId, {
            type: "set_settings",
            content: result.settings,
          });
        });
      }
    } else if (msg.type === "get_connect_url" || msg.type === "get_api_base_url") {
      if (tabId) {
        const base = await getApiBaseUrl();
        const payload = msg.type === "get_connect_url" ? await getConnectUrl() : base;
        const responseType = msg.type === "get_connect_url" ? "set_connect_url" : "set_api_base_url";
        chrome.tabs.sendMessage(tabId, {
          type: responseType,
          content: payload,
        });
      }
    } else if (msg.type === "set_api_base_url") {
      // Store new API base URL
      const newUrl = msg.content as string;
      chrome.storage.local.set({ apiBaseUrl: newUrl }, async () => {
        console.log("API base URL updated to", newUrl);
        // Broadcast updated connect URL back to the settings tab so the UI updates instantly
        if (tabId) {
          disconnectWS();
          const updatedConnectUrl = await getConnectUrl();
          chrome.tabs.sendMessage(tabId, {
            type: "set_connect_url",
            content: updatedConnectUrl,
          });
        }
      });
    } else if (msg.type === "set_provider") {
      const provider = msg.content as Provider;
      chrome.storage.local.set({ provider }, () => {
        console.log("Provider set to", provider);
        if (tabId) {
          chrome.tabs.sendMessage(tabId, {
            type: "set_provider",
            content: provider,
          });
        }
      });
    } else if (msg.type === "get_provider") {
      if (tabId) {
        const provider = await getProvider();
        chrome.tabs.sendMessage(tabId, {
          type: "set_provider",
          content: provider,
        });
      }
    } else if (msg.type === "connect") {
      connectWS();
    } else if (msg.type === "disconnect") {
      disconnectWS();
    } else if (msg.type === "get_connection_status") {
      sendResponse({
        type: "get_connection_status",
        content: socketConnectionStatus,
      });
    } else if (msg.type === "get_models") {
      try {
        const models = await fetchRoomModels();
        sendResponse({ type: "set_models", content: models });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        sendResponse({ type: "set_models", content: [], error: errorMessage });
      }
    }
    return true; // Keep async messaging alive
  }
);
