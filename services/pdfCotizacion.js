// services/pdfCotizacion.js - PDF de una cotización (pdfkit), compartido por la app y el link público
import PDFDocument from "pdfkit";

const AZUL = '#2c5aa0';
const GRIS = '#666666';

export const formatearCLP = (monto) =>
    `$${Math.round(Number(monto) || 0).toLocaleString('es-CL')}`;

const fecha = (valor) => {
    if (!valor) return '-';
    const d = new Date(valor);
    return isNaN(d.getTime()) ? '-' : d.toLocaleDateString('es-CL', { timeZone: 'America/Santiago' });
};

const ESTADOS = {
    borrador: 'Borrador',
    enviada: 'Enviada',
    aprobada: 'Aprobada',
    rechazada: 'Rechazada',
    vencida: 'Vencida'
};

// Escribe el PDF de la cotización en la respuesta HTTP
export const enviarPdfCotizacion = (res, cotizacion) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4', bufferPages: true });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=cotizacion-${cotizacion.numero}.pdf`);
    doc.pipe(res);

    // Encabezado
    doc.fontSize(20).font('Helvetica-Bold').fillColor(AZUL).text('InfraExpert', 50, 50);
    doc.fontSize(9).font('Helvetica').fillColor(GRIS).text('infraexpert.cl', 50, 74);
    doc.fontSize(16).font('Helvetica-Bold').fillColor('#000000')
        .text('COTIZACIÓN', 300, 50, { width: 245, align: 'right' });
    doc.fontSize(11).font('Helvetica').text(cotizacion.numero, 300, 72, { width: 245, align: 'right' });
    doc.moveTo(50, 100).lineTo(545, 100).lineWidth(1).stroke(AZUL);

    // Datos generales
    let y = 115;
    const fila = (etiqueta, valor, x = 50) => {
        doc.fontSize(9).font('Helvetica').fillColor(GRIS).text(etiqueta, x, y);
        doc.fontSize(10).font('Helvetica-Bold').fillColor('#000000').text(valor || '-', x + 85, y, { width: 160 });
    };
    fila('Cliente:', cotizacion.clienteNombre);
    fila('Fecha:', fecha(cotizacion.fechaEnvio || cotizacion.createdAt), 300);
    y += 18;
    fila('Email:', cotizacion.clienteEmail);
    fila('Válida hasta:', cotizacion.fechaVencimiento ? fecha(cotizacion.fechaVencimiento) : `${cotizacion.validezDias} días`, 300);
    y += 18;
    fila('Planta / sitio:', cotizacion.plantaNombre);
    fila('Estado:', ESTADOS[cotizacion.estado] || cotizacion.estado, 300);
    y += 30;

    // Título y descripción
    doc.fontSize(13).font('Helvetica-Bold').fillColor(AZUL).text(cotizacion.titulo, 50, y, { width: 495 });
    y = doc.y + 6;
    if (cotizacion.descripcion) {
        doc.fontSize(10).font('Helvetica').fillColor('#000000').text(cotizacion.descripcion, 50, y, { width: 495 });
        y = doc.y + 12;
    }

    // Tabla de ítems
    const columnas = [
        { titulo: 'Descripción', x: 50, ancho: 215, align: 'left' },
        { titulo: 'Cant.', x: 265, ancho: 45, align: 'right' },
        { titulo: 'Unidad', x: 315, ancho: 60, align: 'left' },
        { titulo: 'P. unitario', x: 375, ancho: 80, align: 'right' },
        { titulo: 'Subtotal', x: 460, ancho: 85, align: 'right' }
    ];
    const encabezadoTabla = () => {
        doc.rect(50, y, 495, 20).fill(AZUL);
        doc.fontSize(9).font('Helvetica-Bold').fillColor('#ffffff');
        for (const c of columnas) doc.text(c.titulo, c.x + 4, y + 6, { width: c.ancho - 8, align: c.align });
        y += 24;
    };
    encabezadoTabla();

    doc.font('Helvetica').fontSize(9).fillColor('#000000');
    cotizacion.items.forEach((item, i) => {
        const alto = Math.max(16, doc.heightOfString(item.descripcion, { width: columnas[0].ancho - 8 }) + 6);
        if (y + alto > 740) {
            doc.addPage();
            y = 50;
            encabezadoTabla();
            doc.font('Helvetica').fontSize(9).fillColor('#000000');
        }
        if (i % 2 === 1) doc.rect(50, y - 3, 495, alto).fill('#f3f6fb').fillColor('#000000');
        const valores = [
            item.descripcion,
            Number(item.cantidad).toLocaleString('es-CL'),
            item.unidad,
            formatearCLP(item.precio_unitario),
            formatearCLP(item.subtotal)
        ];
        columnas.forEach((c, j) => doc.text(valores[j], c.x + 4, y, { width: c.ancho - 8, align: c.align }));
        y += alto;
    });

    // Totales
    if (y + 80 > 760) {
        doc.addPage();
        y = 50;
    }
    y += 8;
    doc.moveTo(330, y).lineTo(545, y).lineWidth(0.5).stroke('#cccccc');
    y += 8;
    const total = (etiqueta, valor, negrita = false) => {
        doc.fontSize(negrita ? 12 : 10).font(negrita ? 'Helvetica-Bold' : 'Helvetica').fillColor('#000000');
        doc.text(etiqueta, 330, y, { width: 120 });
        doc.text(valor, 450, y, { width: 95, align: 'right' });
        y += negrita ? 20 : 16;
    };
    total('Neto', formatearCLP(cotizacion.neto));
    total(`IVA (${Number(cotizacion.tasaIva).toLocaleString('es-CL')}%)`, formatearCLP(cotizacion.iva));
    total('Total', formatearCLP(cotizacion.total), true);

    // Condiciones
    if (cotizacion.condiciones) {
        y += 15;
        if (y > 700) {
            doc.addPage();
            y = 50;
        }
        doc.fontSize(11).font('Helvetica-Bold').fillColor(AZUL).text('Condiciones', 50, y);
        doc.fontSize(9).font('Helvetica').fillColor('#000000').text(cotizacion.condiciones, 50, doc.y + 4, { width: 495 });
    }

    // Pie en cada página
    const paginas = doc.bufferedPageRange();
    for (let i = 0; i < paginas.count; i++) {
        doc.switchToPage(i);
        doc.page.margins.bottom = 0; // escribir bajo el margen sin crear otra página
        doc.fontSize(8).font('Helvetica').fillColor(GRIS).text(
            `${cotizacion.numero} · Página ${i + 1} de ${paginas.count}`,
            50, 790, { width: 495, align: 'center', lineBreak: false }
        );
    }
    doc.end();
};
