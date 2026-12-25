// The public interface of the mantenciones module.
export { MaintenanceModule } from "./http/maintenance-module";
// What the modules above keep an asset's state in step with its orders with.
export {
  hasInspections,
  hasOpenWorkOrder,
  hasWorkOrders,
  openOrderForNewAsset,
} from "./aplicacion/state";
// What the history of an asset tells of its maintenance.
export { inspectionsOfAsset } from "./aplicacion/inspections";
export { ordersOfAsset } from "./aplicacion/orders";
// What the alerts read of maintenance.
export { dueIn } from "./aplicacion/due";
export { calendarDayIn } from "./dominio/dates";
