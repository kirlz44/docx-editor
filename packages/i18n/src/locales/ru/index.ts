import type { PartialLocaleStrings } from "../../index";
import { ruToolbarAndMenus } from "./toolbar-and-menus";
import { ruDialogs } from "./dialogs";
import { ruObjectsAndTables } from "./objects-and-tables";
import { ruReasonsAndMisc } from "./reasons-and-misc";

/** Полный русский словарь интерфейса (терминология MS Word, стандарт РФ). */
export const ruLocaleData: PartialLocaleStrings = {
  _lang: "ru",
  ...ruToolbarAndMenus,
  ...ruDialogs,
  ...ruObjectsAndTables,
  ...ruReasonsAndMisc,
};
