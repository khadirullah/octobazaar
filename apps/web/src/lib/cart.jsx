import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { followPendingPayment } from './payments.js';

const EMPTY_CART = { items: [], itemCount: 0, subtotalPaise: 0 };
const CartContext = createContext(null);

// Keeps the cart in one place so the header count and the cart page agree.
export function CartProvider({ children }) {
  const { user } = useAuth();
  const [cart, setCart] = useState(EMPTY_CART);
  const [loadError, setLoadError] = useState('');
  // The shopper whose cart has come back from the server, or failed to. Until it
  // matches the shopper now logged in, the empty cart above is only a placeholder,
  // and a page must not tell the shopper the cart is empty.
  const [loadedFor, setLoadedFor] = useState(null);
  const loaded = !user || loadedFor === user;

  const refresh = useCallback(async () => {
    if (!user) {
      setCart(EMPTY_CART);
      return EMPTY_CART;
    }
    try {
      const fresh = await api('/api/cart');
      setCart(fresh);
      setLoadError('');
      return fresh;
    } catch (error) {
      setLoadError(error.message);
      return null;
    } finally {
      setLoadedFor(user);
    }
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Follows an order the shopper left while its payment was still being confirmed.
  // This provider stays on every page, so it can refresh the count once the payment
  // has an answer, after the order page is gone.
  const stopFollowing = useRef(null);
  const refreshWhenPaymentSettles = useCallback(
    (orderId) => {
      stopFollowing.current?.();
      stopFollowing.current = followPendingPayment({
        checkStatus: async () => (await api(`/api/orders/${encodeURIComponent(orderId)}`)).status,
        onSettled: refresh,
      });
    },
    [refresh],
  );

  // A logout or a new login ends the follow, so it never asks about one shopper's
  // order with another shopper's login.
  useEffect(() => () => stopFollowing.current?.(), [refresh]);

  const setQuantity = useCallback(async (productId, quantity) => {
    const updated = await api(`/api/cart/items/${encodeURIComponent(productId)}`, {
      method: 'PUT',
      body: { quantity },
    });
    setCart(updated);
    return updated;
  }, []);

  const remove = useCallback(async (productId) => {
    const updated = await api(`/api/cart/items/${encodeURIComponent(productId)}`, { method: 'DELETE' });
    setCart(updated);
    return updated;
  }, []);

  const quantityOf = useCallback(
    (productId) => cart.items.find((item) => item.productId === productId)?.quantity || 0,
    [cart],
  );

  const value = useMemo(
    () => ({ cart, loaded, loadError, refresh, refreshWhenPaymentSettles, setQuantity, remove, quantityOf }),
    [cart, loaded, loadError, refresh, refreshWhenPaymentSettles, setQuantity, remove, quantityOf],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  return useContext(CartContext);
}
