export const env = {}
export class DurableObject {
  constructor(ctx, bindings) {
    this.ctx = ctx
    this.env = bindings
  }
}
