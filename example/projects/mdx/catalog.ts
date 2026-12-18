export interface Product {
  title: string;
  description: string;
  price: number;
  currency: string;
  quantity: number;
}

export const product: Product = {
  title: "Studio headphones",
  description: "Over-ear, noise cancelling",
  price: 249,
  currency: "USD",
  quantity: 12,
};
