
const nombrePrestadorPanel = document.getElementById("nombrePrestadorPanel");
const mensaje = document.getElementById("mensaje");
const resumenSection = document.getElementById("resumen");
const horasAcumuladas = document.getElementById("horasAcumuladas");
const horasFaltantes = document.getElementById("horasFaltantes");
const horarioTexto = document.getElementById("horarioTexto");

const fechaManual = document.getElementById("fechaManual");
const entradaManual = document.getElementById("entradaManual");
const salidaManual = document.getElementById("salidaManual");
const actividadManual = document.getElementById("actividadManual");
const btnRegistroManual = document.getElementById("btnRegistroManual");

const formEditarRegistro = document.getElementById("formEditarRegistro");
const registroEditandoId = document.getElementById("registroEditandoId");
const editarFecha = document.getElementById("editarFecha");
const editarEntrada = document.getElementById("editarEntrada");
const editarSalida = document.getElementById("editarSalida");
const editarActividad = document.getElementById("editarActividad");
const btnGuardarEdicion = document.getElementById("btnGuardarEdicion");
const btnCancelarEdicion = document.getElementById("btnCancelarEdicion");

const btnVerHistorialCompleto = document.getElementById("btnVerHistorialCompleto");
const btnOcultarHistorialCompleto = document.getElementById("btnOcultarHistorialCompleto");
const historialCompletoSection = document.getElementById("historialCompletoSection");
const tablaHistorialCompletoPrestador = document.getElementById("tablaHistorialCompletoPrestador");
const vistaInicioPrestador = document.getElementById("vistaInicioPrestador");

const bloqueRegistroManual = document.getElementById("bloqueRegistroManual");
const avisoEstatusPrestador = document.getElementById("avisoEstatusPrestador");
const etiquetaEstatusPrestador = document.getElementById("etiquetaEstatusPrestador");
const tituloAvisoEstatus = document.getElementById("tituloAvisoEstatus");
const textoAvisoEstatus = document.getElementById("textoAvisoEstatus");

const prestadorIdActual = sessionStorage.getItem("prestador_id");
const prestadorNombreActual = sessionStorage.getItem("prestador_nombre");

let puedeEditarRegistros = false;
let temporizadorMensaje;

// MENSAJES
function mostrarMensaje(texto, tipo) {
  mensaje.textContent = texto;
  mensaje.className = `mensaje ${tipo}`;

  clearTimeout(temporizadorMensaje);

  temporizadorMensaje = setTimeout(() => {
    mensaje.textContent = "";
    mensaje.className = "mensaje";
  }, 4000);
}

// FECHAS
function fechaParaInput(fecha) {
  return String(fecha || "").slice(0, 10);
}

function fechaParaMostrar(fecha) {
  const iso = fechaParaInput(fecha);
  const partes = iso.split("-");

  return partes.length === 3
    ? `${partes[2]}/${partes[1]}/${partes[0].slice(-2)}`
    : iso;
}

// ESTATUS DEL PRESTADOR
function aplicarVistaPorEstatus(estatus) {
  const estaFinalizado = estatus === "finalizado";
  const estaArchivado = estatus === "archivado";
  const estaBloqueado = estaFinalizado || estaArchivado;

  puedeEditarRegistros = !estaBloqueado;

  [
    btnRegistroManual,
    fechaManual,
    entradaManual,
    salidaManual,
    actividadManual
  ].forEach(elemento => {
    elemento.disabled = estaBloqueado;
  });

  avisoEstatusPrestador.classList.toggle("hidden", !estaBloqueado);
  bloqueRegistroManual.classList.toggle("hidden", estaBloqueado);

  if (!estaBloqueado) return;

  limpiarFormularioEdicion();

  if (estaFinalizado) {
    etiquetaEstatusPrestador.textContent = "Finalizado";
    tituloAvisoEstatus.textContent = "Servicio social finalizado";
    textoAvisoEstatus.textContent =
      "Este prestador ya fue marcado como finalizado por el responsable. Puede consultar su resumen e historial, pero ya no puede registrar nuevas horas.";
  } else {
    etiquetaEstatusPrestador.textContent = "Archivado";
    tituloAvisoEstatus.textContent = "Prestador archivado";
    textoAvisoEstatus.textContent =
      "Este prestador se encuentra archivado. Sus registros se conservan como historial, pero ya no puede usar el panel de registro.";
  }
}

// RESUMEN PERSONAL
async function cargarResumen() {
  if (!prestadorIdActual) {
    window.location.href = "index.html";
    return;
  }

  try {
    const respuesta = await fetch(
      `/api/resumen/${encodeURIComponent(prestadorIdActual)}`
    );

    const data = await respuesta.json();

    if (!respuesta.ok) {
      mostrarMensaje(
        data.mensaje || "Error al cargar resumen.",
        "error"
      );
      return;
    }

    horasAcumuladas.textContent =
      Number(data.resumen.horas_acumuladas).toFixed(2);

    horasFaltantes.textContent =
      Number(data.resumen.horas_faltantes).toFixed(2);

    horarioTexto.textContent = data.resumen.horario || "---";

    aplicarVistaPorEstatus(data.resumen.estatus);
    resumenSection.classList.remove("hidden");

  } catch (error) {
    console.error(error);
    mostrarMensaje("Error al conectar con el servidor.", "error");
  }
}

// CREAR CELDAS DEL HISTORIAL
function agregarCelda(fila, contenido) {
  const celda = document.createElement("td");
  celda.textContent = contenido;
  fila.appendChild(celda);
  return celda;
}

// ABRIR FORMULARIO DE EDICIÓN
function abrirEditor(registro) {
  if (!puedeEditarRegistros) return;

  registroEditandoId.value = registro.id;
  editarFecha.value = fechaParaInput(registro.fecha);
  editarEntrada.value = registro.hora_entrada || "";
  editarSalida.value = registro.hora_salida || "";
  editarActividad.value = registro.actividad || "";

  formEditarRegistro.classList.remove("hidden");

  formEditarRegistro.scrollIntoView({
    behavior: "smooth",
    block: "start"
  });
}

// CARGAR HISTORIAL COMPLETO
async function cargarHistorialCompleto() {
  if (!prestadorIdActual) {
    mostrarMensaje("No se encontró el prestador actual.", "error");
    return;
  }

  try {
    const respuesta = await fetch(
      `/api/prestadores/${encodeURIComponent(prestadorIdActual)}/registros`
    );

    const registros = await respuesta.json();

    if (!respuesta.ok) {
      mostrarMensaje(
        registros.mensaje || "Error al cargar historial.",
        "error"
      );
      return;
    }

    tablaHistorialCompletoPrestador.replaceChildren();

    if (registros.length === 0) {
      const fila = document.createElement("tr");
      const celda = agregarCelda(
        fila,
        "Todavía no tienes registros guardados."
      );

      celda.colSpan = 6;
      tablaHistorialCompletoPrestador.appendChild(fila);

    } else {
      registros.forEach(registro => {
        const fila = document.createElement("tr");

        [
          fechaParaMostrar(registro.fecha),
          registro.hora_entrada || "-",
          registro.hora_salida || "-",
          Number(registro.horas).toFixed(2),
          registro.actividad || "-"
        ].forEach(valor => agregarCelda(fila, valor));

        const acciones = document.createElement("td");

        if (puedeEditarRegistros) {
          const boton = document.createElement("button");

          boton.type = "button";
          boton.className = "icon-btn btn-editar-registro";
          boton.title = "Editar registro";

          boton.setAttribute(
            "aria-label",
            `Editar registro del ${fechaParaMostrar(registro.fecha)}`
          );

          boton.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg"
                 width="18"
                 height="18"
                 viewBox="0 0 24 24"
                 fill="none"
                 stroke="currentColor"
                 stroke-width="2"
                 stroke-linecap="round"
                 stroke-linejoin="round"
                 aria-hidden="true">
              <path d="M12 20h9"/>
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L9 17l-4 1 1-4Z"/>
            </svg>
          `;

          boton.addEventListener("click", () => {
            abrirEditor(registro);
          });

          acciones.appendChild(boton);
        }

        fila.appendChild(acciones);
        tablaHistorialCompletoPrestador.appendChild(fila);
      });
    }

    vistaInicioPrestador.classList.add("hidden");
    historialCompletoSection.classList.remove("hidden");
    btnVerHistorialCompleto.classList.add("hidden");

    window.scrollTo({
      top: 0,
      behavior: "smooth"
    });

  } catch (error) {
    console.error(error);
    mostrarMensaje("Error al cargar el historial.", "error");
  }
}

// LIMPIAR EDICIÓN
function limpiarFormularioEdicion() {
  registroEditandoId.value = "";
  editarFecha.value = "";
  editarEntrada.value = "";
  editarSalida.value = "";
  editarActividad.value = "";

  formEditarRegistro.classList.add("hidden");
}

// REGRESAR AL PANEL
function ocultarHistorialCompleto() {
  limpiarFormularioEdicion();

  historialCompletoSection.classList.add("hidden");
  vistaInicioPrestador.classList.remove("hidden");
  btnVerHistorialCompleto.classList.remove("hidden");

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

// GUARDAR HORAS MANUALES
async function guardarRegistroManual() {
  if (!prestadorIdActual) {
    mostrarMensaje("No se encontró el prestador actual.", "error");
    return;
  }

  if (!puedeEditarRegistros) {
    mostrarMensaje(
      "No puedes registrar horas con este estatus.",
      "error"
    );
    return;
  }

  if (!fechaManual.value || !entradaManual.value || !salidaManual.value) {
    mostrarMensaje(
      "Completa fecha, hora de entrada y hora de salida.",
      "error"
    );
    return;
  }

  btnRegistroManual.disabled = true;

  try {
    const respuesta = await fetch("/api/registro-manual", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prestador_id: prestadorIdActual,
        fecha: fechaManual.value,
        hora_entrada: entradaManual.value,
        hora_salida: salidaManual.value,
        actividad: actividadManual.value.trim()
      })
    });

    const resultado = await respuesta.json();

    if (!respuesta.ok) {
      mostrarMensaje(
        resultado.mensaje || "Error al guardar el registro.",
        "error"
      );
      return;
    }

    mostrarMensaje(
      `${resultado.mensaje} Horas agregadas: ${Number(resultado.horas).toFixed(2)}`,
      "success"
    );

    [
      fechaManual,
      entradaManual,
      salidaManual,
      actividadManual
    ].forEach(campo => {
      campo.value = "";
    });

    await cargarResumen();

  } catch (error) {
    console.error(error);
    mostrarMensaje("Error al conectar con el servidor.", "error");

  } finally {
    btnRegistroManual.disabled = !puedeEditarRegistros;
  }
}

// GUARDAR CAMBIOS DE UN REGISTRO
async function guardarEdicionRegistro() {
  const id = registroEditandoId.value;

  if (!id) {
    mostrarMensaje(
      "No hay ningún registro seleccionado para editar.",
      "error"
    );
    return;
  }

  if (!puedeEditarRegistros) {
    mostrarMensaje(
      "No puedes editar registros con este estatus.",
      "error"
    );
    return;
  }

  if (!editarFecha.value || !editarEntrada.value || !editarSalida.value) {
    mostrarMensaje(
      "Completa fecha, hora de entrada y hora de salida.",
      "error"
    );
    return;
  }

  btnGuardarEdicion.disabled = true;

  try {
    const respuesta = await fetch(
      `/api/registros/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          fecha: editarFecha.value,
          hora_entrada: editarEntrada.value,
          hora_salida: editarSalida.value,
          actividad: editarActividad.value.trim()
        })
      }
    );

    const resultado = await respuesta.json();

    if (!respuesta.ok) {
      mostrarMensaje(
        resultado.mensaje || "Error al actualizar.",
        "error"
      );
      return;
    }

    limpiarFormularioEdicion();

    await cargarResumen();
    await cargarHistorialCompleto();

    mostrarMensaje(
      resultado.mensaje || "Registro actualizado correctamente.",
      "success"
    );

  } catch (error) {
    console.error(error);
    mostrarMensaje("Error al conectar con el servidor.", "error");

  } finally {
    btnGuardarEdicion.disabled = false;
  }
}

// EVENTOS DE LOS BOTONES
btnRegistroManual.addEventListener("click", guardarRegistroManual);
btnGuardarEdicion.addEventListener("click", guardarEdicionRegistro);
btnCancelarEdicion.addEventListener("click", limpiarFormularioEdicion);
btnVerHistorialCompleto.addEventListener("click", cargarHistorialCompleto);
btnOcultarHistorialCompleto.addEventListener("click", ocultarHistorialCompleto);

// INICIALIZACIÓN
if (!prestadorIdActual) {
  window.location.href = "index.html";
} else {
  nombrePrestadorPanel.textContent = prestadorNombreActual || "Prestador";
  cargarResumen();
}
