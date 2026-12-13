/**
 * The decision widget of the Live Host: its sheet and its spec (specs/dmn.ts)
 * on the shared widget core.
 */
import "./dmn-styles.css";

import { bootWidget } from "./core/widget";
import { dmnSpec } from "./specs/dmn";

bootWidget(dmnSpec);
