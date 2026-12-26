/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as events from "../events.js";
import type * as feeds from "../feeds.js";
import type * as files from "../files.js";
import type * as http from "../http.js";
import type * as maintenance from "../maintenance.js";
import type * as model from "../model.js";
import type * as notes from "../notes.js";
import type * as tasks from "../tasks.js";
import type * as tokens from "../tokens.js";
import type * as web from "../web.js";
import type * as workspace from "../workspace.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  events: typeof events;
  feeds: typeof feeds;
  files: typeof files;
  http: typeof http;
  maintenance: typeof maintenance;
  model: typeof model;
  notes: typeof notes;
  tasks: typeof tasks;
  tokens: typeof tokens;
  web: typeof web;
  workspace: typeof workspace;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
