import {describe,expect,it} from "vitest";
import {receiptLimitError,type ReceivingItem} from "../receiving";

const row={remaining_qty:24,stock_uom:"Pcs",uom:"Carton",conversion_factor:12,stock_precision:6,tracking:[{batch_no:"A",serial_no:null,qty:12},{batch_no:"B",serial_no:null,qty:12}]} as ReceivingItem;
describe("receipt edit limits",()=>{
  it("rejects quantities above the transfer in either unit",()=>{
    expect(receiptLimitError(row,{qty:"3",uom:"Carton"})).toContain("Only 24 Pcs");
    expect(receiptLimitError(row,{qty:"25",uom:"Pcs"})).toContain("Only 24 Pcs");
    expect(receiptLimitError(row,{qty:"2",uom:"Carton"})).toBe("");
    expect(receiptLimitError(row,{qty:"0.5",uom:"Carton"})).toBe("");
  });
  it("rejects excess per batch even when the total fits",()=>{
    expect(receiptLimitError(row,{qty:"13",uom:"Pcs",allocations:[{batch_no:"A",serial_no:null,qty:13}]})).toContain("Only 12 Pcs");
  });
  it("allows intermediate allocation edits within the limits",()=>{
    expect(receiptLimitError(row,{qty:"12",uom:"Pcs",allocations:[{batch_no:"A",serial_no:null,qty:5}]})).toBe("");
  });
});
