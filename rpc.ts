import { Rpc } from "@opencode/plugin/rpc"

const CONFIGURED_SCHEMA = {
  type: "object",
  properties: {
    enabled: { type: ["boolean", "null"] },
    mode: { type: ["string", "null"] },
    reviewEverySteps: { type: ["number", "null"] },
    model: { type: ["string", "null"] },
    timeoutMs: { type: ["number", "null"] },
    maxTranscriptChars: { type: ["number", "null"] },
    showComposerPill: { type: ["boolean", "null"] },
  },
  required: ["enabled", "mode", "reviewEverySteps", "model", "timeoutMs", "maxTranscriptChars", "showComposerPill"],
  additionalProperties: false,
} as const

const RESOLVED_SCHEMA = {
  type: "object",
  properties: {
    enabled: { type: "boolean" },
    mode: { type: "string" },
    reviewEverySteps: { type: "number" },
    model: { type: ["string", "null"] },
    timeoutMs: { type: "number" },
    maxTranscriptChars: { type: "number" },
    showComposerPill: { type: "boolean" },
  },
  required: ["enabled", "mode", "reviewEverySteps", "model", "timeoutMs", "maxTranscriptChars", "showComposerPill"],
  additionalProperties: false,
} as const

const SETTINGS_SCHEMA = {
  type: "object",
  properties: {
    configured: CONFIGURED_SCHEMA,
    defaults: RESOLVED_SCHEMA,
    effective: RESOLVED_SCHEMA,
  },
  required: ["configured", "defaults", "effective"],
  additionalProperties: false,
} as const

const SESSION_SETTINGS_SCHEMA = {
  type: "object",
  properties: {
    configured: {
      type: "object",
      properties: {
        enabled: { type: ["boolean", "null"] },
        model: { type: ["string", "null"] },
      },
      required: ["enabled", "model"],
      additionalProperties: false,
    },
    effective: {
      type: "object",
      properties: {
        enabled: { type: "boolean" },
        model: { type: ["string", "null"] },
        active: { type: "boolean" },
      },
      required: ["enabled", "model", "active"],
      additionalProperties: false,
    },
  },
  required: ["configured", "effective"],
  additionalProperties: false,
} as const

export const AdvisorRpc = Rpc.define({
  id: "advisor",
  methods: {
    getSettings: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: SETTINGS_SCHEMA,
    },
    getSessionSettings: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: SESSION_SETTINGS_SCHEMA,
    },
    updateSessionSettings: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          enabled: { type: ["boolean", "null"] },
          model: { type: ["string", "null"] },
        },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: SESSION_SETTINGS_SCHEMA,
      errors: {
        invalid_settings: {
          type: "object",
          properties: { field: { type: "string" }, message: { type: "string" } },
          required: ["field", "message"],
          additionalProperties: false,
        },
      },
    },
    updateSettings: {
      input: {
        type: "object",
        properties: {
          enabled: { type: ["boolean", "null"] },
          mode: { type: ["string", "null"] },
          reviewEverySteps: { type: ["number", "null"] },
          model: { type: ["string", "null"] },
          timeoutMs: { type: ["number", "null"] },
          maxTranscriptChars: { type: ["number", "null"] },
          showComposerPill: { type: ["boolean", "null"] },
        },
        additionalProperties: false,
      },
      output: SETTINGS_SCHEMA,
      errors: {
        invalid_settings: {
          type: "object",
          properties: { field: { type: "string" }, message: { type: "string" } },
          required: ["field", "message"],
          additionalProperties: false,
        },
      },
    },
    resetSettings: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: SETTINGS_SCHEMA,
      errors: {
        reset_failed: {
          type: "object",
          properties: { field: { type: "string" }, message: { type: "string" } },
          required: ["field", "message"],
          additionalProperties: false,
        },
      },
    },
  },
  events: {},
})
