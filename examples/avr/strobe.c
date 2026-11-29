// LED chaser on Arduino pins 8..12 (PORTB0..4), ATmega328P @ 16 MHz
#define F_CPU 16000000UL
#include <avr/io.h>
#include <util/delay.h>
int main(void) {
  DDRB = 0x1F;
  for (;;) {
    for (uint8_t i = 0; i < 4; i++) { PORTB = 1 << i; _delay_ms(50); }
    for (uint8_t i = 4; i > 0; i--) { PORTB = 1 << i; _delay_ms(50); }
  }
}
