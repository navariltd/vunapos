import { SearchSelect } from "../../../components/ui/SearchSelect";

type Salesperson = { sales_person: string; display_name?: string };

export function SalespersonSelector({
  id,
  people,
  value,
  disabled,
  onSelect,
}: {
  id: string;
  people: Salesperson[];
  value: string;
  disabled: boolean;
  onSelect: (value: string) => void;
}) {
  return (
    <SearchSelect
      id={id}
      options={people.map((p) => ({
        value: p.sales_person,
        label: p.display_name,
      }))}
      value={value}
      disabled={disabled}
      onSelect={onSelect}
      placeholder="Select salesperson"
      searchLabel="Search salespeople"
      listLabel="Salespeople"
      emptyLabel="No salespeople found."
    />
  );
}
