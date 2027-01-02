import { LinkCombobox } from "../../../components/ui/LinkCombobox";
import type { CustomerAddressDTO } from "../types";

export function ShippingAddressSelector({
  addresses = [], value, loading = false, invalid, errorId, onSelect,
}: {
  addresses?: CustomerAddressDTO[];
  value: string;
  loading?: boolean;
  invalid?: boolean;
  errorId?: string;
  onSelect: (value: string) => void;
}) {
  const options = addresses.map(address => ({
    value: address.name,
    label: address.address_title || address.name,
    description: [address.address_line1, address.city].filter(Boolean).join(" · "),
  }));
  // Keep a restored draft's selection readable without making it a new search result.
  const selected = options.find(option => option.value === value)
    ?? (value ? { value, label: value } : undefined);
  return (
    <LinkCombobox
      invalid={invalid}
      errorId={errorId}
      label="Shipping address"
      inputLabel="Shipping address"
      placeholder={loading ? "Loading addresses…" : addresses.length ? "Search addresses" : "No saved addresses"}
      listLabel="Shipping addresses"
      openLabel="Open address list"
      clearLabel="Clear shipping address"
      emptyLabel={addresses.length ? "No addresses found." : "No saved addresses"}
      loadingLabel="Loading addresses…"
      disabled={loading}
      loading={loading}
      options={options}
      selected={selected}
      onSelect={onSelect}
      onClear={() => onSelect("")}
    />
  );
}
