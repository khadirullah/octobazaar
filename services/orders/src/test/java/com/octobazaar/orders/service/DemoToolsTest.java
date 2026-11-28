package com.octobazaar.orders.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.octobazaar.orders.OctobazaarProperties;
import com.octobazaar.orders.api.ApiException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class DemoToolsTest {

    private static DemoTools withSwitch(boolean enabled) {
        return new DemoTools(new OctobazaarProperties("secret", "internal", "http://catalog", "http://users",
                "http://cart", enabled));
    }

    @Test
    void whenTheSwitchIsOffTheToolsAnswerNotFound() {
        DemoTools tools = withSwitch(false);

        assertThat(tools.enabled()).isFalse();
        assertThatThrownBy(tools::requireEnabled)
                .isInstanceOfSatisfying(ApiException.class,
                        error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.NOT_FOUND))
                .hasMessage("Not found");
    }

    @Test
    void whenTheSwitchIsOnTheToolsAreAllowed() {
        DemoTools tools = withSwitch(true);

        assertThat(tools.enabled()).isTrue();
        assertThatCode(tools::requireEnabled).doesNotThrowAnyException();
    }
}
