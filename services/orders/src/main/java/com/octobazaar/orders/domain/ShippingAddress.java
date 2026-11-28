package com.octobazaar.orders.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;

/** A copy of the address at checkout. Later edits to the saved address do not change old orders. */
@Embeddable
public class ShippingAddress {

    @Column(name = "ship_full_name")
    private String fullName;

    @Column(name = "ship_phone")
    private String phone;

    @Column(name = "ship_line1")
    private String line1;

    @Column(name = "ship_line2")
    private String line2;

    @Column(name = "ship_city")
    private String city;

    @Column(name = "ship_state")
    private String state;

    @Column(name = "ship_pincode")
    private String pincode;

    protected ShippingAddress() {
    }

    public ShippingAddress(String fullName, String phone, String line1, String line2,
                           String city, String state, String pincode) {
        this.fullName = fullName;
        this.phone = phone;
        this.line1 = line1;
        this.line2 = line2 == null ? "" : line2;
        this.city = city;
        this.state = state;
        this.pincode = pincode;
    }

    public String getFullName() { return fullName; }
    public String getPhone() { return phone; }
    public String getLine1() { return line1; }
    public String getLine2() { return line2; }
    public String getCity() { return city; }
    public String getState() { return state; }
    public String getPincode() { return pincode; }
}
