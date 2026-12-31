import { handlePaywallRequest } from "../../lib/paywall/app.js";
import { unavailableResponse } from "../../lib/paywall/http.js";

export default {
  async fetch(request) {
    try {
      return (await handlePaywallRequest(request)) || unavailableResponse();
    } catch {
      return unavailableResponse();
    }
  },
};
