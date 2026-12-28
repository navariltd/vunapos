import { useCallback, useState } from "react";
import { UserRound } from "lucide-react";

import { LinkCombobox } from "../../../components/ui/LinkCombobox";
import type { CustomerDTO } from "../types";
import { useCustomerSearch } from "../hooks/useCustomerSearch";
import { CustomerCreateSheet } from "./CustomerCreateSheet";

type CustomerSelectorProps = {
  borderLabel?: string;
  showIcon?: boolean;
  allowCreate?: boolean;
  onClear?: () => void;
  onSelect: (customer: CustomerDTO) => void;
  posProfile?: string;
  selectedCustomer?: CustomerDTO | null;
};

const customerOption = (customer: CustomerDTO) => ({
  value: customer.customer,
  label: customer.customer_name,
  description: customer.mobile_no || customer.email_id || customer.customer,
});

export function CustomerSelector({
  borderLabel = "Customer", showIcon = false, allowCreate = true,
  onClear, onSelect, posProfile, selectedCustomer,
}: CustomerSelectorProps) {
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [createSheetName, setCreateSheetName] = useState<string | null>(null);
  const { customers, isLoading, error, search } = useCustomerSearch(query, posProfile, isOpen);
  const onSearchChange = useCallback((value: string, open: boolean) => {
    setQuery(value);
    setIsOpen(open);
  }, []);

  return (
    <>
      <LinkCombobox
        label={borderLabel}
        inputLabel="Select customer"
        placeholder="Search name, phone, email or ID"
        listLabel="Customers"
        openLabel="Open customer list"
        clearLabel="Clear selected customer"
        emptyLabel="No customers found."
        loadingLabel="Searching customers..."
        options={customers.map(customerOption)}
        selected={selectedCustomer ? customerOption(selectedCustomer) : undefined}
        icon={showIcon ? <UserRound aria-hidden="true" className="size-4" /> : undefined}
        loading={isLoading}
        error={error}
        onRetry={search}
        onSearchChange={onSearchChange}
        onClear={onClear}
        onSelect={(value) => {
          const customer = customers.find(row => row.customer === value);
          if (customer) onSelect(customer);
        }}
        onCreate={allowCreate ? setCreateSheetName : undefined}
        createLabel="Create customer"
      />
      {createSheetName !== null ? (
        <CustomerCreateSheet
          posProfile={posProfile}
          initialName={createSheetName}
          onClose={() => setCreateSheetName(null)}
          onSelect={onSelect}
        />
      ) : null}
    </>
  );
}
