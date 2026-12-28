# Alfreds Brücke zu einem Sprachgerät im Haus (ESPHome-Sprachsatellit). Klein gehalten: Python und ein paar fertige Bausteine.
FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt ./
RUN pip install --no-cache-dir --root-user-action=ignore -r requirements.txt
COPY *.py ./
# Welche Fassung der Brücke das ist. Setzt scripts/dc aus Git ein, Alfred vergleicht sie mit der erwarteten
ARG BRUECKE_FASSUNG=unbekannt
ENV ALFRED_FASSUNG=$BRUECKE_FASSUNG
USER 1000:1000
CMD ["python", "satellit.py"]
