import { cleanup, fireEvent, render } from "@testing-library/react-native";

jest.mock("react-native-paper", () => ({
  Text: require("react-native").Text,
}));

jest.mock("@/features/pos/hooks/usePosBootstrap", () => ({
  usePosBootstrap: jest.fn(),
}));

jest.mock("@/features/pos/hooks/usePosCustomerDetails", () => ({
  usePosCustomerDetails: jest.fn(),
}));

jest.mock("@/theme/AppearanceProvider", () => ({
  useAppearance: () => ({
    palette: {
      background: "#ffffff",
      border: "#cccccc",
      error: "#cc2929",
      onPrimary: "#ffffff",
      onSurface: "#111111",
      onSurfaceMuted: "#666666",
      primary: "#16794c",
      surface: "#ffffff",
      surfaceContainer: "#f3f3f3",
    },
  }),
}));

const mockUseNetworkStatus = jest.fn();
jest.mock("@/services/NetworkStatusProvider", () => ({
  useNetworkStatus: () => mockUseNetworkStatus(),
}));

import { usePosBootstrap } from "@/features/pos/hooks/usePosBootstrap";
import { usePosCustomerDetails } from "@/features/pos/hooks/usePosCustomerDetails";
import { PosCustomerDetailsScreen } from "@/features/pos/screens/PosCustomerDetailsScreen";

const mockUsePosBootstrap = jest.mocked(usePosBootstrap);
const mockUsePosCustomerDetails = jest.mocked(usePosCustomerDetails);
const onBack = jest.fn();
const onOpenInvoice = jest.fn();
const onOpenPaymentEntry = jest.fn();
const onReceivePayment = jest.fn();
const onStartSale = jest.fn();
const reloadBootstrap = jest.fn();
const reloadDetails = jest.fn();

describe("PosCustomerDetailsScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseNetworkStatus.mockReturnValue({ connectionStatus: "online" });
    mockUsePosBootstrap.mockReturnValue({
      data: {
        payment_modes: [],
        pos_profile: { currency: "KES", name: "POS-001" },
      },
      error: null,
      isLoading: false,
      reload: reloadBootstrap,
    });
    mockUsePosCustomerDetails.mockReturnValue({
      data: {
        addresses: [{
          name: "Shipping",
          address_line1: "42 Vuna Street",
          address_line2: "Suite 5",
          city: "Nairobi",
          country: "Kenya",
          pincode: "00100",
          state: "Nairobi County",
        }],
        as_of: "2026-09-07 10:00:00",
        balance: 1250,
        contact: { phone: "+254 700 000 000" },
        customer: {
          currency: "KES",
          customer: "CUST-001",
          customer_group: "Retail",
          customer_name: "Example customer",
          customer_type: "Company",
          email_id: "customer@example.com",
          is_walkin: true,
          tax_id: "P012345678X",
          territory: "Kenya",
        },
        loyalty: { points: 24, program: "Vuna rewards", tier: "Gold" },
        invoices: [],
        payments: [],
      },
      error: null,
      isLoading: false,
      reload: reloadDetails,
    });
  });

  afterEach(async () => {
    await cleanup();
  });

  it("renders the linked customer profile and allows starting a new sale", async () => {
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onStartSale={onStartSale}
      />,
    );

    expect(mockUsePosCustomerDetails).toHaveBeenCalledWith({
      customer: "CUST-001",
      posProfile: "POS-001",
    });
    expect(screen.getByText("Example customer")).toBeTruthy();
    expect(screen.getByText("CUST-001 · Retail")).toBeTruthy();
    expect(screen.getByText("KES 1,250.00")).toBeTruthy();
    expect(screen.getByText("24")).toBeTruthy();
    expect(screen.getByText("07/09/2026 10:00:00")).toBeTruthy();
    expect(screen.getByText("+254 700 000 000")).toBeTruthy();
    expect(screen.getByText("customer@example.com")).toBeTruthy();
    expect(
      screen.getByText(
        "42 Vuna Street, Suite 5, Nairobi, Nairobi County, Kenya, 00100",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Receive payment")).toBeNull();
    expect(screen.getByText("No submitted invoices available.")).toBeTruthy();
    expect(
      screen.getByText("No permitted Payment Entries available."),
    ).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Start new sale"));
    expect(onStartSale).toHaveBeenCalledWith({
      customer: "CUST-001",
      customerName: "Example customer",
      isWalkin: true,
      mobile: "+254 700 000 000",
      taxId: "P012345678X",
    });
  });

  it("keeps loaded customer details visible when background configuration refresh fails", async () => {
    const bootstrap = mockUsePosBootstrap();
    mockUsePosBootstrap.mockReturnValue({ ...bootstrap, error: "Temporary refresh failure" });
    const screen = await render(
      <PosCustomerDetailsScreen customer="CUST-001" onBack={onBack} onStartSale={onStartSale} />,
    );

    expect(screen.getByText("Example customer")).toBeTruthy();
    expect(screen.queryByText("Temporary refresh failure")).toBeNull();
  });

  it("keeps loaded customer details visible after a recoverable detail refresh failure", async () => {
    const details = mockUsePosCustomerDetails({ customer: "CUST-001", posProfile: "POS-001" });
    mockUsePosCustomerDetails.mockReturnValue({
      ...details,
      error: "Connection interrupted",
      isRecoverableError: true,
    } as never);
    const screen = await render(
      <PosCustomerDetailsScreen customer="CUST-001" onBack={onBack} onStartSale={onStartSale} />,
    );

    expect(screen.getByText("Example customer")).toBeTruthy();
    expect(screen.queryByText("Connection interrupted")).toBeNull();
  });

  it("hides loaded customer details after confirmed profile invalidation", async () => {
    const bootstrap = mockUsePosBootstrap();
    mockUsePosBootstrap.mockReturnValue({
      ...bootstrap, error: "POS access was revoked.", isScopeInvalidated: true,
    });
    const screen = await render(
      <PosCustomerDetailsScreen customer="CUST-001" onBack={onBack} onStartSale={onStartSale} />,
    );
    expect(screen.queryByText("Example customer")).toBeNull();
    expect(screen.getByText("POS access was revoked.")).toBeTruthy();
  });

  it("returns to the customer directory", async () => {
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onStartSale={onStartSale}
      />,
    );

    await fireEvent.press(screen.getByLabelText("Back to customers"));

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("shows a customer-detail loading state", async () => {
    mockUsePosCustomerDetails.mockReturnValue({
      data: null,
      error: null,
      isLoading: true,
      reload: reloadDetails,
    });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onStartSale={onStartSale}
      />,
    );

    expect(screen.getByText("Loading customer details…")).toBeTruthy();
  });

  it("uses the SPA-equivalent missing contact, address, and loyalty fallbacks", async () => {
    mockUsePosCustomerDetails.mockReturnValue({
      data: {
        addresses: [],
        as_of: "2026-09-07 10:00:00",
        balance: 0,
        contact: null,
        customer: {
          customer: "CUST-001",
          customer_name: "Example customer",
          customer_type: null,
          email_id: null,
          mobile_no: null,
          territory: null,
        },
        loyalty: null,
        invoices: [],
        payments: [],
      },
      error: null,
      isLoading: false,
      reload: reloadDetails,
    });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onStartSale={onStartSale}
      />,
    );

    expect(screen.getByText("Not enrolled")).toBeTruthy();
    expect(screen.getByText("No phone number")).toBeTruthy();
    expect(screen.getByText("No email address")).toBeTruthy();
    expect(
      screen.getByText("No addresses available."),
    ).toBeTruthy();
  });

  it("shows server-provided invoice status and financial fields, and opens the selected invoice", async () => {
    mockUsePosCustomerDetails.mockReturnValue({
      data: {
        as_of: "2026-09-07 10:00:00",
        balance: 0,
        customer: { customer: "CUST-001", customer_name: "Example customer" },
        invoices: [
          {
            currency: "KES",
            grand_total: 120,
            is_return: false,
            name: "ACC-SINV-001",
            outstanding_amount: 0,
            paid_amount: 120,
            posting_date: "2026-09-01",
            status: "Paid",
          },
          {
            currency: "KES",
            grand_total: 120,
            is_return: false,
            name: "ACC-SINV-002",
            outstanding_amount: 40,
            paid_amount: 80,
            posting_date: "2026-09-02",
            status: "Partly Paid",
          },
          {
            currency: "KES",
            grand_total: 120,
            is_return: false,
            name: "ACC-SINV-003",
            outstanding_amount: 120,
            paid_amount: 0,
            posting_date: "2026-09-03",
            status: "Unpaid",
          },
          {
            currency: "KES",
            grand_total: 120,
            is_return: false,
            name: "ACC-SINV-004",
            outstanding_amount: 120,
            paid_amount: 0,
            posting_date: "2026-09-04",
            status: "Overdue",
          },
          {
            currency: "KES",
            grand_total: -120,
            is_return: true,
            name: "ACC-CN-001",
            outstanding_amount: 0,
            paid_amount: 0,
            posting_date: "2026-09-05",
            status: "Credit Note",
          },
        ],
        loyalty: null,
      },
      error: null,
      isLoading: false,
      reload: reloadDetails,
    });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onOpenInvoice={onOpenInvoice}
        onStartSale={onStartSale}
      />,
    );

    expect(screen.getByText("Recent invoices")).toBeTruthy();
    expect(screen.getAllByText("Paid")).toHaveLength(6);
    expect(screen.getByText("Partly Paid")).toBeTruthy();
    expect(screen.getByText("Unpaid")).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Credit Note")).toBeTruthy();
    expect(screen.getAllByText("KES 120.00")).toHaveLength(7);
    await fireEvent.press(
      screen.getByRole("button", { name: "Open customer invoice ACC-SINV-002" }),
    );
    expect(onOpenInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ name: "ACC-SINV-002", status: "Partly Paid" }),
    );
  });

  it("shows permitted customer payments and opens the selected payment entry", async () => {
    mockUsePosCustomerDetails.mockReturnValue({
      data: {
        as_of: "2026-09-07 10:00:00",
        balance: 0,
        customer: { customer: "CUST-001", customer_name: "Example customer" },
        invoices: [],
        loyalty: null,
        payments: [
          {
            mode_of_payment: "Cash",
            name: "ACC-PAY-001",
            posting_date: "2026-09-06",
            received_amount: 200,
            unallocated_amount: 50,
          },
          {
            mode_of_payment: null,
            name: "ACC-PAY-002",
            posting_date: "2026-09-05",
            received_amount: 120,
            unallocated_amount: 0,
          },
        ],
      },
      error: null,
      isLoading: false,
      reload: reloadDetails,
    });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onOpenPaymentEntry={onOpenPaymentEntry}
        onStartSale={onStartSale}
      />,
    );

    expect(screen.getByText("Recent payments")).toBeTruthy();
    expect(screen.getByText("Cash")).toBeTruthy();
    expect(screen.getByText("Unspecified")).toBeTruthy();
    expect(screen.getByText("KES 200.00")).toBeTruthy();
    expect(screen.getByText("KES 50.00")).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: "Open customer payment ACC-PAY-001" }),
    );
    expect(onOpenPaymentEntry).toHaveBeenCalledWith(
      expect.objectContaining({ name: "ACC-PAY-001", unallocated_amount: 50 }),
    );
  });

  it("shows a retryable detail error and lets the cashier return to customers", async () => {
    mockUsePosCustomerDetails.mockReturnValue({
      data: null,
      error: "You do not have access to this customer.",
      isLoading: false,
      reload: reloadDetails,
    });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onStartSale={onStartSale}
      />,
    );

    expect(screen.getByText("You do not have access to this customer.")).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: "Retry customer details" }),
    );
    expect(reloadBootstrap).toHaveBeenCalledTimes(1);
    expect(reloadDetails).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Back to customers" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("explains when the selected customer is unavailable", async () => {
    mockUsePosCustomerDetails.mockReturnValue({
      data: null,
      error: null,
      isLoading: false,
      reload: reloadDetails,
    });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onStartSale={onStartSale}
      />,
    );

    expect(screen.getByText("Customer not found.")).toBeTruthy();
  });

  it("opens Receive with the current customer selected", async () => {
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onReceivePayment={onReceivePayment}
        onStartSale={onStartSale}
      />,
    );

    await fireEvent.press(screen.getByLabelText("Receive payment"));

    expect(onReceivePayment).toHaveBeenCalledWith({
      customer: "CUST-001",
      customerName: "Example customer",
      isWalkin: true,
      mobile: "+254 700 000 000",
      taxId: "P012345678X",
    });
  });

  it("hides Receive payment when the POS Profile does not allow customer payments", async () => {
    mockUsePosBootstrap.mockReturnValue({
      data: {
        payment_modes: [],
        pos_profile: {
          allow_customer_payments: false,
          currency: "KES",
          name: "POS-001",
        },
      },
      error: null,
      isLoading: false,
      reload: reloadBootstrap,
    });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onReceivePayment={onReceivePayment}
        onStartSale={onStartSale}
      />,
    );

    expect(screen.queryByLabelText("Receive payment")).toBeNull();
  });

  it("keeps Start new sale available offline and explains server confirmation", async () => {
    mockUseNetworkStatus.mockReturnValue({ connectionStatus: "offline" });
    const screen = await render(
      <PosCustomerDetailsScreen
        customer="CUST-001"
        onBack={onBack}
        onStartSale={onStartSale}
      />,
    );

    expect(
      screen.getByText(
        "Server confirmation is required before starting a sale or receiving payment.",
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Start new sale"));
    expect(onStartSale).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "CUST-001" }),
    );
  });
});
