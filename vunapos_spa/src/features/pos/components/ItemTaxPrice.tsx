import type { ItemDTO } from "../types";
import { formatCurrency } from "../utils";
import { FittedText } from "../../../components/ui/FittedText";

type ItemTaxPriceProps = {
  currency?: string;
  item: ItemDTO;
  align?: "left" | "right";
  fit?: boolean;
};

export function ItemTaxLabel({
  item,
  reserveSpace = false,
  catalogue = false,
}: {
  item: ItemDTO;
  reserveSpace?: boolean;
  catalogue?: boolean;
}) {
  const tax = item.item_tax;
  if (!tax || (tax.tax_rate <= 0 && !catalogue)) {
    if (catalogue) return <p className="text-[11px] text-on-surface-variant">Tax at checkout</p>;
    return reserveSpace ? (
      <span aria-hidden="true" className="block h-4" />
    ) : null;
  }
  return (
    <p className={catalogue ? "text-[11px] text-on-surface-variant" : "text-xs text-on-surface-variant"} title={tax.template}>
      {tax.inclusive_tax_rate > 0 && tax.exclusive_tax_rate > 0
        ? `Mixed tax · ${tax.tax_rate}%`
        : tax.inclusive
          ? `Tax incl. · ${tax.tax_rate}%`
          : `Tax excl. · ${tax.tax_rate}%`}
    </p>
  );
}

export function ItemTaxPrice({
  currency,
  item,
  align = "left",
  fit = false,
}: ItemTaxPriceProps) {
  const tax = item.item_tax;
  const alignment = align === "right" ? "text-right" : "text-left";
  const effectiveRate = tax?.tax_rate ? tax.gross_rate : Number(item.rate || 0);
  const originalRate = Number(item.price_list_rate ?? item.rate ?? 0);
  const originalDisplayRate =
    Number(item.rate || 0) > 0
      ? effectiveRate * (originalRate / Number(item.rate))
      : originalRate;
  const hasPricingDiscount = Boolean(
    item.pricing_rule && originalDisplayRate > effectiveRate,
  );
  const productPromotion =
    item.pricing_rule?.kind === "product"
      ? item.pricing_rule.free_items
          ?.map((freeItem) =>
            `Get ${freeItem.qty} ${freeItem.uom || ""} ${freeItem.item_name || freeItem.item_code} free`.replace(
              /\s+/g,
              " ",
            ),
          )
          .join(" · ")
      : null;
  const price = (
    <div
      className={`tabular-nums ${alignment}`}
      title={item.pricing_rule?.pricing_rules.join(", ") || tax?.template}
    >
      {hasPricingDiscount ? (
        <p className="text-xs text-on-surface-variant line-through">
          {formatCurrency(originalDisplayRate, currency)}
        </p>
      ) : null}
      {fit ? <FittedText className="text-[13px] leading-[17px] min-[600px]:text-[15px] min-[600px]:leading-[18px] font-semibold text-on-surface" text={formatCurrency(effectiveRate, currency)} /> :
        <p className="text-sm font-semibold text-on-surface">{formatCurrency(effectiveRate, currency)}</p>}
      {hasPricingDiscount ? (
        <p className="text-xs font-medium text-primary">
          {item.pricing_rule?.discount_percentage}% off
        </p>
      ) : null}
      {productPromotion ? (
        <p className="max-w-44 text-xs font-medium text-primary">
          {productPromotion}
        </p>
      ) : null}
    </div>
  );
  if (!tax || tax.tax_rate <= 0) {
    return price;
  }
  return price;
}
