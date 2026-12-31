import { handlePaywallRequest } from "../lib/paywall/app.js";
import { unavailableResponse } from "../lib/paywall/http.js";

export default {
  async fetch(request) {
    try {
      const response = await handlePaywallRequest(request);
      return response || unavailableResponse();
    } catch {
      return unavailableResponse();
    }
  },
};
