// The public interface of the reportes module.
// For who puts the value of each asset next to the rest of it.
export { currentValue } from "./dominio/valuation";
// For who draws the sheet of what a person holds.
export {
  PersonSheetFailed,
  type PersonSheetRenderer,
} from "./aplicacion/person-sheet-ports";
export { createPersonSheetRenderer } from "./infraestructura/worker-person-sheet-renderer";
export { LabelModule } from "./http/label-module";
export { ValuationModule } from "./http/valuation-module";
