package com.octobazaar.orders.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

@Entity
@Table(name = "order_items")
public class OrderItem {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "order_id")
    private ShopOrder order;

    @Column(name = "product_id")
    private String productId;

    @Column(name = "product_name")
    private String productName;

    @Column(name = "unit_price_paise")
    private long unitPricePaise;

    private int quantity;

    protected OrderItem() {
    }

    public OrderItem(String productId, String productName, long unitPricePaise, int quantity) {
        this.productId = productId;
        this.productName = productName;
        this.unitPricePaise = unitPricePaise;
        this.quantity = quantity;
    }

    void attachTo(ShopOrder order) {
        this.order = order;
    }

    public long lineTotalPaise() {
        return unitPricePaise * quantity;
    }

    public String getProductId() { return productId; }
    public String getProductName() { return productName; }
    public long getUnitPricePaise() { return unitPricePaise; }
    public int getQuantity() { return quantity; }
}
