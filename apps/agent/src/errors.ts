/** Trying again would only spend more requests. */
export abstract class PermanentFailure extends Error {}

export class AgentGaveUp extends PermanentFailure {}

/** For example a wrong key or model name. */
export class RequestRejected extends PermanentFailure {}

export class QuotaExhausted extends PermanentFailure {}
