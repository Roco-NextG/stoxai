from zeroconf import ServiceBrowser, Zeroconf
import time

class Listener:
    def add_service(self, zc, service_type, name):
        info = zc.get_service_info(service_type, name)
        if info:
            ip = ".".join(str(b) for b in info.addresses[0])
            props = {k.decode(): v.decode() if v else None for k, v in info.properties.items()}
            print(f"Encontrado: {name}")
            print(f"  IP: {ip}")
            print(f"  deviceid: {props.get('id')}")
            print()

zc = Zeroconf()
listener = Listener()
browser = ServiceBrowser(zc, "_ewelink._tcp.local.", listener)
print("Buscando enchufes Sonoff en la red (10 segundos)...")
time.sleep(10)
zc.close()
