/** The agent ran out of steps or tokens without an acceptable report. */
export class AgentGaveUp extends Error {}

/** The provider refused the request itself, for example a wrong key or model name. */
export class RequestRejected extends Error {}

/** No more model requests today, whether by our cap or the provider's quota. */
export class QuotaExhausted extends Error {}
