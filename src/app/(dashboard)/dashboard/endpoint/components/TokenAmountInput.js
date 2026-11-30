import Input from "@/shared/components/Input.js";

export default function TokenAmountInput({ label, value, onChange, ...props }) {
  return (
    <Input {...props} label={label} aria-label={label} type="text" inputMode="numeric"
      value={value.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}
      onChange={(event) => {
        const amount = event.target.value.replace(/[,\s]/g, "");
        if (/^\d*$/.test(amount)) onChange(amount);
      }} />
  );
}
