require("dotenv").config();

const express = require("express");
const { Pool } = require("pg");
const cors = require("cors");
const path = require("path");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);

const app = express();
const PORT = process.env.PORT || 3000;

app.set("trust proxy", 1);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false,
  },
});

if (!process.env.SESSION_SECRET) {
  throw new Error("Falta configurar SESSION_SECRET en el archivo .env");
}

const sessionStore = new PgSession({
  pool: pool,
  tableName: "session",
  createTableIfMissing: true,
});

app.use(
  session({
    store: sessionStore,
    name: "servicio_social.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 8 * 60 * 60 * 1000,
    },
  }),
);

function verificarResponsable(req, res, next) {
  if (req.session?.responsableAutorizado === true) {
    return next();
  }

  return res.status(401).json({
    mensaje: "No tienes autorización para realizar esta operación.",
  });
}

pool
  .connect()
  .then((client) => {
    console.log("Base de datos Supabase conectada correctamente.");
    client.release();
  })
  .catch((error) => {
    console.error("Error al conectar con Supabase:", error.message);
  });

function obtenerFechaActual() {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Mexico_City",
  });
}

function obtenerHoraActual() {
  return new Date().toLocaleTimeString("en-GB", {
    timeZone: "America/Mexico_City",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function fechaEsFutura(fecha) {
  const hoy = obtenerFechaActual();
  return fecha > hoy;
}

function calcularHoras(horaEntrada, horaSalida) {
  const entradaTexto = horaEntrada.substring(0, 5);
  const salidaTexto = horaSalida.substring(0, 5);

  const [h1, m1] = entradaTexto.split(":").map(Number);
  const [h2, m2] = salidaTexto.split(":").map(Number);

  const entrada = h1 * 60 + m1;
  const salida = h2 * 60 + m2;

  const diferenciaMinutos = salida - entrada;

  if (diferenciaMinutos <= 0) {
    return 0;
  }

  return diferenciaMinutos / 60;
}

const TOLERANCIA_MINUTOS = 15;

function convertirHoraAMinutos(hora) {
  if (!hora) {
    return null;
  }

  const horaTexto = hora.substring(0, 5);
  const [horas, minutos] = horaTexto.split(":").map(Number);

  if (Number.isNaN(horas) || Number.isNaN(minutos)) {
    return null;
  }

  return horas * 60 + minutos;
}

function convertirMinutosAHora(totalMinutos) {
  const horas = Math.floor(totalMinutos / 60);
  const minutos = totalMinutos % 60;

  return `${String(horas).padStart(2, "0")}:${String(minutos).padStart(2, "0")}`;
}

function obtenerRangoHorasHorario(horario) {
  if (!horario) {
    return null;
  }

  const partes = horario.split(" de ");

  if (partes.length !== 2) {
    return null;
  }

  const horasTexto = partes[1];
  const horas = horasTexto.split(" a ");

  if (horas.length !== 2) {
    return null;
  }

  const horaEntradaOficial = horas[0];
  const horaSalidaOficial = horas[1];

  if (!horaEntradaOficial || !horaSalidaOficial) {
    return null;
  }

  return {
    horaEntradaOficial,
    horaSalidaOficial,
  };
}

function ajustarHoraEntradaPorHorario(horaReal, horario) {
  const rango = obtenerRangoHorasHorario(horario);

  if (!rango) {
    return horaReal;
  }

  const minutosReales = convertirHoraAMinutos(horaReal);
  const minutosEntradaOficial = convertirHoraAMinutos(rango.horaEntradaOficial);

  if (minutosReales === null || minutosEntradaOficial === null) {
    return horaReal;
  }

  const limiteInferior = minutosEntradaOficial - TOLERANCIA_MINUTOS;
  const limiteSuperior = minutosEntradaOficial + TOLERANCIA_MINUTOS;

  if (minutosReales >= limiteInferior && minutosReales <= limiteSuperior) {
    return convertirMinutosAHora(minutosEntradaOficial);
  }

  return horaReal;
}

function ajustarHoraSalidaPorHorario(horaReal, horario) {
  const rango = obtenerRangoHorasHorario(horario);

  if (!rango) {
    return horaReal;
  }

  const minutosReales = convertirHoraAMinutos(horaReal);
  const minutosSalidaOficial = convertirHoraAMinutos(rango.horaSalidaOficial);

  if (minutosReales === null || minutosSalidaOficial === null) {
    return horaReal;
  }

  const limiteInferior = minutosSalidaOficial - TOLERANCIA_MINUTOS;
  const limiteSuperior = minutosSalidaOficial + TOLERANCIA_MINUTOS;

  if (minutosReales >= limiteInferior && minutosReales <= limiteSuperior) {
    return convertirMinutosAHora(minutosSalidaOficial);
  }

  return horaReal;
}

function normalizarNombrePeriodo(nombre) {
  const nombreLimpio = nombre ? nombre.trim() : "";

  const periodosValidos = ["Primavera", "Verano", "Otoño"];

  const periodoEncontrado = periodosValidos.find(
    (periodo) => periodo.toLowerCase() === nombreLimpio.toLowerCase(),
  );

  return periodoEncontrado || "";
}

function validarAnioPeriodo(anio) {
  const anioNumero = Number(anio);
  const anioActual = new Date().getFullYear();

  if (!Number.isInteger(anioNumero)) {
    return null;
  }

  if (anioNumero < 2020 || anioNumero > anioActual + 30) {
    return null;
  }

  return anioNumero;
}

async function obtenerOCrearPeriodo(nombre, anio) {
  const nombrePeriodo = normalizarNombrePeriodo(nombre);
  const anioPeriodo = validarAnioPeriodo(anio);

  if (!nombrePeriodo || !anioPeriodo) {
    return null;
  }

  const periodoExistente = await pool.query(
    `
    SELECT id, nombre, anio, estatus, es_actual
    FROM periodos
    WHERE nombre = $1
    AND anio = $2
    LIMIT 1
    `,
    [nombrePeriodo, anioPeriodo],
  );

  if (periodoExistente.rows.length > 0) {
    return periodoExistente.rows[0];
  }

  const nuevoPeriodo = await pool.query(
    `
    INSERT INTO periodos (nombre, anio, estatus, es_actual)
    VALUES ($1, $2, 'activo', false)
    RETURNING id, nombre, anio, estatus, es_actual
    `,
    [nombrePeriodo, anioPeriodo],
  );

  return nuevoPeriodo.rows[0];
}

async function validarPrestadorParaRegistroHoras(prestadorId) {
  const resultado = await pool.query(
    `
    SELECT
      p.id,
      p.nombre,
      p.horario,
      COALESCE(p.estatus, 'activo') AS estatus,
      p.periodo_id,
      per.nombre AS periodo_nombre,
      per.anio AS periodo_anio,
      COALESCE(per.estatus, 'activo') AS periodo_estatus
    FROM prestadores p
    LEFT JOIN periodos per ON p.periodo_id = per.id
    WHERE p.id = $1
    LIMIT 1
    `,
    [prestadorId],
  );

  if (resultado.rows.length === 0) {
    return {
      puedeRegistrar: false,
      status: 404,
      mensaje: "Prestador no encontrado.",
    };
  }

  const prestador = resultado.rows[0];

  if (prestador.estatus === "finalizado" || prestador.estatus === "archivado") {
    return {
      puedeRegistrar: false,
      status: 403,
      mensaje:
        "No puedes registrar horas porque este prestador ya no se encuentra activo.",
    };
  }

  if (!prestador.periodo_id) {
    return {
      puedeRegistrar: false,
      status: 409,
      mensaje: "Este prestador no tiene un periodo asignado.",
    };
  }

  if (prestador.periodo_estatus === "archivado") {
    return {
      puedeRegistrar: false,
      status: 403,
      mensaje:
        "Este periodo ya fue cerrado. Solo puedes consultar tu historial.",
    };
  }

  return {
    puedeRegistrar: true,
    prestador,
  };
}

/* LOGIN RESPONSABLE */

app.post("/api/responsable/login", (req, res) => {
  const { pin } = req.body;

  if (!pin) {
    return res.status(400).json({
      mensaje: "Debes ingresar la contraseña.",
    });
  }

  if (!process.env.PIN_RESPONSABLE) {
    return res.status(500).json({
      mensaje: "No hay contraseña del responsable configurada en el servidor.",
    });
  }

  if (pin !== process.env.PIN_RESPONSABLE) {
    return res.status(401).json({
      mensaje: "Contraseña incorrecta. Inténtalo nuevamente.",
    });
  }

  // Crear una nueva sesión después de validar la contraseña.
  req.session.regenerate((error) => {
    if (error) {
      console.error("Error al crear la sesión:", error);

      return res.status(500).json({
        mensaje: "No se pudo iniciar la sesión.",
      });
    }

    // Marcar la sesión como autorizada.
    req.session.responsableAutorizado = true;

    // Guardar la sesión en PostgreSQL.
    req.session.save((error) => {
      if (error) {
        console.error("Error al guardar la sesión:", error);

        return res.status(500).json({
          mensaje: "No se pudo guardar la sesión.",
        });
      }

      return res.json({
        mensaje: "Acceso autorizado.",
      });
    });
  });
});

// Consultar si el responsable tiene una sesión activa.
app.get("/api/responsable/sesion", (req, res) => {
  if (req.session?.responsableAutorizado === true) {
    return res.json({
      autenticado: true,
    });
  }

  return res.status(401).json({
    autenticado: false,
    mensaje: "No hay una sesión activa.",
  });
});

// Cerrar la sesión del responsable.
app.post("/api/responsable/logout", (req, res) => {
  req.session.destroy((error) => {
    if (error) {
      console.error("Error al cerrar la sesión:", error);

      return res.status(500).json({
        mensaje: "No se pudo cerrar la sesión.",
      });
    }

    res.clearCookie("servicio_social.sid", {
      path: "/",
    });

    return res.json({
      mensaje: "Sesión cerrada correctamente.",
    });
  });
});

/* PERIODOS */

app.get("/api/periodos", async (req, res) => {
  try {
    const resultado = await pool.query(
      `
      SELECT id, nombre, anio, estatus, es_actual
      FROM periodos
      ORDER BY anio ASC,
        CASE nombre
          WHEN 'Primavera' THEN 1
          WHEN 'Verano' THEN 2
          WHEN 'Otoño' THEN 3
          ELSE 4
        END
      `,
    );

    res.json(resultado.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener periodos.",
    });
  }
});

app.get("/api/periodos/actual", async (req, res) => {
  try {
    const resultado = await pool.query(
      `
      SELECT id, nombre, anio, estatus, es_actual
      FROM periodos
      WHERE es_actual = true
      LIMIT 1
      `,
    );

    if (resultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "No hay un periodo actual configurado.",
      });
    }

    res.json(resultado.rows[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener el periodo actual.",
    });
  }
});

app.post(
  "/api/periodos/obtener-o-crear",
  verificarResponsable,
  async (req, res) => {
    try {
      const { nombre, anio } = req.body;

      const periodo = await obtenerOCrearPeriodo(nombre, anio);

      if (!periodo) {
        return res.status(400).json({
          mensaje: "Periodo o año inválido.",
        });
      }

      res.json({
        mensaje: "Periodo listo.",
        periodo,
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({
        mensaje: "Error al obtener o crear periodo.",
      });
    }
  },
);

app.patch(
  "/api/periodos/:id/cerrar",
  verificarResponsable,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const periodoId = Number(req.params.id);
      let { siguiente_periodo, siguiente_anio } = req.body;

      if (!Number.isInteger(periodoId) || periodoId <= 0) {
        return res.status(400).json({
          mensaje: "El periodo seleccionado no es válido.",
        });
      }

      siguiente_periodo = siguiente_periodo ? siguiente_periodo.trim() : "";
      siguiente_anio = siguiente_anio || null;

      const nombreSiguientePeriodo = normalizarNombrePeriodo(siguiente_periodo);
      const anioSiguientePeriodo = validarAnioPeriodo(siguiente_anio);

      if (!nombreSiguientePeriodo || !anioSiguientePeriodo) {
        return res.status(400).json({
          mensaje: "Debes seleccionar un periodo y año válido para continuar.",
        });
      }

      await client.query("BEGIN");

      const periodoActualResultado = await client.query(
        `
      SELECT id, nombre, anio, estatus, es_actual
      FROM periodos
      WHERE id = $1
      LIMIT 1
      `,
        [periodoId],
      );

      if (periodoActualResultado.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          mensaje: "Periodo no encontrado.",
        });
      }

      const periodoActual = periodoActualResultado.rows[0];

      if (periodoActual.estatus === "archivado") {
        await client.query("ROLLBACK");
        return res.status(409).json({
          mensaje: "Este periodo ya se encuentra archivado.",
        });
      }

      let siguientePeriodoResultado = await client.query(
        `
      SELECT id, nombre, anio, estatus, es_actual
      FROM periodos
      WHERE nombre = $1
      AND anio = $2
      LIMIT 1
      `,
        [nombreSiguientePeriodo, anioSiguientePeriodo],
      );

      let siguientePeriodo;

      if (siguientePeriodoResultado.rows.length === 0) {
        const nuevoPeriodoResultado = await client.query(
          `
        INSERT INTO periodos (nombre, anio, estatus, es_actual)
        VALUES ($1, $2, 'activo', false)
        RETURNING id, nombre, anio, estatus, es_actual
        `,
          [nombreSiguientePeriodo, anioSiguientePeriodo],
        );

        siguientePeriodo = nuevoPeriodoResultado.rows[0];
      } else {
        siguientePeriodo = siguientePeriodoResultado.rows[0];
      }

      if (siguientePeriodo.id === periodoActual.id) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          mensaje:
            "El siguiente periodo no puede ser el mismo que estás cerrando.",
        });
      }

      await client.query(
        `
      UPDATE prestadores
      SET estatus = 'archivado'
      WHERE periodo_id = $1
      `,
        [periodoActual.id],
      );

      await client.query(
        `
      UPDATE periodos
      SET estatus = 'archivado',
          es_actual = false
      WHERE id = $1
      `,
        [periodoActual.id],
      );

      await client.query(
        `
      UPDATE periodos
      SET es_actual = false
      `,
      );

      await client.query(
        `
      UPDATE periodos
      SET estatus = 'activo',
          es_actual = true
      WHERE id = $1
      `,
        [siguientePeriodo.id],
      );

      await client.query("COMMIT");

      res.json({
        mensaje: `Periodo ${periodoActual.nombre} ${periodoActual.anio} cerrado y archivado correctamente.`,
        periodo_cerrado: periodoActual,
        periodo_actual: {
          id: siguientePeriodo.id,
          nombre: nombreSiguientePeriodo,
          anio: anioSiguientePeriodo,
          estatus: "activo",
          es_actual: true,
        },
      });
    } catch (error) {
      await client.query("ROLLBACK");
      console.error(error);
      res.status(500).json({
        mensaje: "Error al cerrar y archivar periodo.",
      });
    } finally {
      client.release();
    }
  },
);

/* REGISTRAR PRESTADOR */

app.post("/api/prestadores", async (req, res) => {
  try {
    let {
      nombre,
      matricula,
      carrera,
      horario,
      horas_requeridas,
      periodo,
      anio_periodo,
    } = req.body;

    nombre = nombre ? nombre.trim() : "";
    matricula = matricula ? matricula.trim() : "";
    carrera = carrera ? carrera.trim() : "";
    horario = horario ? horario.trim() : "";
    horas_requeridas = Number(horas_requeridas);
    periodo = periodo ? periodo.trim() : "Verano";
    anio_periodo = anio_periodo || 2026;

    if (!nombre) {
      return res.status(400).json({ mensaje: "El nombre es obligatorio." });
    }

    if (!matricula) {
      return res.status(400).json({ mensaje: "La matrícula es obligatoria." });
    }

    if (!carrera) {
      return res.status(400).json({ mensaje: "La carrera es obligatoria." });
    }

    if (!horario) {
      return res.status(400).json({ mensaje: "El horario es obligatorio." });
    }

    if (!horas_requeridas || horas_requeridas <= 0) {
      return res.status(400).json({
        mensaje: "Las horas requeridas deben ser mayor a 0.",
      });
    }

    // Buscar únicamente periodos que ya existen y están activos.
    const resultadoPeriodo = await pool.query(
      `
      SELECT id, nombre, anio
      FROM periodos
      WHERE nombre = $1
        AND anio = $2
        AND estatus = 'activo'
      LIMIT 1
      `,
      [periodo, anio_periodo],
    );

    if (resultadoPeriodo.rows.length === 0) {
      return res.status(400).json({
        mensaje: "El periodo seleccionado no existe o está cerrado.",
      });
    }

    const periodoSeleccionado = resultadoPeriodo.rows[0];

    const fechaRegistro = obtenerFechaActual();

    const resultado = await pool.query(
      `
      INSERT INTO prestadores
      (nombre, matricula, carrera, horario, horas_requeridas, fecha_registro, estatus, periodo_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id
      `,
      [
        nombre,
        matricula,
        carrera,
        horario,
        horas_requeridas,
        fechaRegistro,
        "activo",
        periodoSeleccionado.id,
      ],
    );

    res.json({
      mensaje: "Prestador registrado correctamente.",
      id: resultado.rows[0].id,
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        mensaje: "Ya existe un prestador registrado con esa matrícula.",
      });
    }

    console.error(error);
    res.status(500).json({
      mensaje: "Error al registrar prestador.",
    });
  }
});

/* LISTAR PRESTADORES */

app.get("/api/prestadores", async (req, res) => {
  try {
    const resultado = await pool.query(
      `
      SELECT id, nombre, matricula, carrera, horario, horas_requeridas, estatus
      FROM prestadores
      ORDER BY nombre ASC
      `,
    );

    res.json(resultado.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener prestadores.",
    });
  }
});

/* BUSCAR PRESTADOR */

app.get("/api/prestadores/buscar/:texto", async (req, res) => {
  try {
    const texto = req.params.texto.trim();

    if (!texto) {
      return res.status(400).json({
        mensaje: "Debes escribir un nombre o matrícula.",
      });
    }

    const resultado = await pool.query(
      `
      SELECT id, nombre, matricula, carrera, horario, horas_requeridas, estatus
      FROM prestadores
      WHERE matricula = $1
      OR nombre ILIKE $2
      LIMIT 1
      `,
      [texto, `%${texto}%`],
    );

    if (resultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "No se encontró ningún prestador con ese nombre o matrícula.",
      });
    }

    res.json({
      mensaje: "Prestador encontrado.",
      prestador: resultado.rows[0],
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al buscar prestador.",
    });
  }
});

/* MARCAR ENTRADA */

app.post("/api/entrada", async (req, res) => {
  try {
    const { prestador_id, actividad } = req.body;

    if (!prestador_id) {
      return res.status(400).json({
        mensaje: "Debes seleccionar un prestador.",
      });
    }

    const fecha = obtenerFechaActual();
    const horaEntradaReal = obtenerHoraActual();

    const validacionPrestador =
      await validarPrestadorParaRegistroHoras(prestador_id);

    if (!validacionPrestador.puedeRegistrar) {
      return res.status(validacionPrestador.status).json({
        mensaje: validacionPrestador.mensaje,
      });
    }

    const prestador = validacionPrestador.prestador;

    const horaEntrada = ajustarHoraEntradaPorHorario(
      horaEntradaReal,
      prestador.horario,
    );

    const abiertoResultado = await pool.query(
      `
      SELECT id
      FROM registros
      WHERE prestador_id = $1
      AND hora_salida IS NULL
      ORDER BY id DESC
      LIMIT 1
      `,
      [prestador_id],
    );

    if (abiertoResultado.rows.length > 0) {
      return res.status(409).json({
        mensaje: "Ya tienes una entrada abierta. Primero debes marcar salida.",
      });
    }

    await pool.query(
      `
      INSERT INTO registros
      (prestador_id, fecha, hora_entrada, actividad)
      VALUES ($1, $2, $3, $4)
      `,
      [prestador_id, fecha, horaEntrada, actividad || ""],
    );

    res.json({
      mensaje: "Entrada registrada correctamente.",
      hora_entrada: horaEntrada,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al registrar entrada.",
    });
  }
});

/* MARCAR SALIDA */

app.post("/api/salida", async (req, res) => {
  try {
    const { prestador_id, actividad } = req.body;

    if (!prestador_id) {
      return res.status(400).json({
        mensaje: "Debes seleccionar un prestador.",
      });
    }

    const horaSalidaReal = obtenerHoraActual();

    const validacionPrestador =
      await validarPrestadorParaRegistroHoras(prestador_id);

    if (!validacionPrestador.puedeRegistrar) {
      return res.status(validacionPrestador.status).json({
        mensaje: validacionPrestador.mensaje,
      });
    }

    const prestador = validacionPrestador.prestador;

    const horaSalida = ajustarHoraSalidaPorHorario(
      horaSalidaReal,
      prestador.horario,
    );

    const registroResultado = await pool.query(
      `
      SELECT id, hora_entrada,  actividad
      FROM registros
      WHERE prestador_id = $1
      AND hora_salida IS NULL
      ORDER BY id DESC
      LIMIT 1
      `,
      [prestador_id],
    );

    if (registroResultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "No tienes una entrada abierta para registrar salida.",
      });
    }

    const registro = registroResultado.rows[0];
    const horas = calcularHoras(registro.hora_entrada, horaSalida);

    let actividadFinal = registro.actividad || "";
    const actividadSalida = actividad ? actividad.trim() : "";

    if (actividadSalida) {
      if (actividadFinal) {
        actividadFinal = `${actividadFinal}\n${actividadSalida}`;
      } else {
        actividadFinal = actividadSalida;
      }
    }

    if (horas <= 0) {
      return res.status(400).json({
        mensaje: "La hora de salida debe ser mayor que la hora de entrada.",
      });
    }

    await pool.query(
      `
      UPDATE registros
      SET hora_salida = $1,
          horas = $2,
          actividad = $3
      WHERE id = $4
      `,
      [horaSalida, horas, actividadFinal, registro.id],
    );

    res.json({
      mensaje: "Salida registrada correctamente.",
      hora_salida: horaSalida,
      horas,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al registrar salida.",
    });
  }
});

/* REGISTRO MANUAL */

app.post("/api/registro-manual", async (req, res) => {
  try {
    const { prestador_id, fecha, hora_entrada, hora_salida, actividad } =
      req.body;

    if (!prestador_id) {
      return res.status(400).json({
        mensaje: "Debes seleccionar un prestador.",
      });
    }

    if (!fecha) {
      return res.status(400).json({
        mensaje: "Debes seleccionar una fecha.",
      });
    }

    if (fechaEsFutura(fecha)) {
      return res.status(400).json({
        mensaje: "No puedes registrar horas en una fecha futura.",
      });
    }

    if (!hora_entrada || !hora_salida) {
      return res.status(400).json({
        mensaje: "Debes seleccionar hora de entrada y hora de salida.",
      });
    }

    const horas = calcularHoras(hora_entrada, hora_salida);

    if (horas <= 0) {
      return res.status(400).json({
        mensaje: "La hora de salida debe ser mayor que la hora de entrada.",
      });
    }

    const validacionPrestador =
      await validarPrestadorParaRegistroHoras(prestador_id);

    if (!validacionPrestador.puedeRegistrar) {
      return res.status(validacionPrestador.status).json({
        mensaje: validacionPrestador.mensaje,
      });
    }

    const cruceResultado = await pool.query(
      `
      SELECT id
      FROM registros
      WHERE prestador_id = $1
      AND fecha = $2
      AND hora_entrada < $3
      AND hora_salida > $4
      LIMIT 1
      `,
      [prestador_id, fecha, hora_salida, hora_entrada],
    );

    if (cruceResultado.rows.length > 0) {
      return res.status(409).json({
        mensaje: "Ya existe un registro que se cruza con ese horario.",
      });
    }

    await pool.query(
      `
      INSERT INTO registros
      (prestador_id, fecha, hora_entrada, hora_salida, horas, actividad)
      VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [prestador_id, fecha, hora_entrada, hora_salida, horas, actividad || ""],
    );

    res.json({
      mensaje: "Registro manual guardado correctamente.",
      horas,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al guardar el registro manual.",
    });
  }
});

/* RESUMEN DEL PRESTADOR */

app.get("/api/resumen/:id", async (req, res) => {
  try {
    const prestadorId = req.params.id;

    const resumenResultado = await pool.query(
      `
      SELECT
        p.id,
        p.nombre,
        p.matricula,
        p.carrera,
        p.horario,
        p.horas_requeridas,
        p.estatus,
        COALESCE(SUM(r.horas), 0) AS horas_acumuladas,
        GREATEST(
          p.horas_requeridas - COALESCE(SUM(r.horas), 0),
          0
        ) AS horas_faltantes
      FROM prestadores p
      LEFT JOIN registros r ON p.id = r.prestador_id
      WHERE p.id = $1
      GROUP BY p.id
      `,
      [prestadorId],
    );

    if (resumenResultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "Prestador no encontrado.",
      });
    }

    const registrosResultado = await pool.query(
      `
      SELECT
        id,
        TO_CHAR(fecha, 'YYYY-MM-DD') AS fecha,
        TO_CHAR(hora_entrada, 'HH24:MI') AS hora_entrada,
        TO_CHAR(hora_salida, 'HH24:MI') AS hora_salida,
        horas,
        actividad
      FROM registros
      WHERE prestador_id = $1
      ORDER BY fecha DESC, id DESC
      LIMIT 10
      `,
      [prestadorId],
    );

    res.json({
      resumen: resumenResultado.rows[0],
      registros: registrosResultado.rows,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener resumen.",
    });
  }
});

/* HISTORIAL COMPLETO DEL PRESTADOR */

app.get("/api/prestadores/:id/registros", async (req, res) => {
  try {
    const prestadorId = req.params.id;

    const prestadorResultado = await pool.query(
      `
      SELECT id
      FROM prestadores
      WHERE id = $1
      `,
      [prestadorId],
    );

    if (prestadorResultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "Prestador no encontrado.",
      });
    }

    const resultado = await pool.query(
      `
      SELECT
        id,
        TO_CHAR(fecha, 'YYYY-MM-DD') AS fecha,
        TO_CHAR(hora_entrada, 'HH24:MI') AS hora_entrada,
        TO_CHAR(hora_salida, 'HH24:MI') AS hora_salida,
        horas,
        actividad
      FROM registros
      WHERE prestador_id = $1
      ORDER BY fecha DESC, id DESC
      `,
      [prestadorId],
    );

    res.json(resultado.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener historial completo del prestador.",
    });
  }
});

/* REPORTE MENSUAL GENERAL */

app.get("/api/reportes/mensual-general", async (req, res) => {
  try {
    const { mes, periodo_id } = req.query;

    if (!mes) {
      return res.status(400).json({
        mensaje: "El mes del reporte es obligatorio.",
      });
    }

    let periodoId = periodo_id ? Number(periodo_id) : null;

    if (periodo_id && (!Number.isInteger(periodoId) || periodoId <= 0)) {
      return res.status(400).json({
        mensaje: "El periodo seleccionado no es válido.",
      });
    }

    if (!periodoId) {
      const periodoActualResultado = await pool.query(
        `
        SELECT id
        FROM periodos
        WHERE es_actual = true
        LIMIT 1
        `,
      );

      if (periodoActualResultado.rows.length === 0) {
        return res.status(404).json({
          mensaje: "No hay un periodo actual configurado.",
        });
      }

      periodoId = periodoActualResultado.rows[0].id;
    }

    const fechaInicio = `${mes}-01`;

    const resultado = await pool.query(
      `
      SELECT
        p.id,
        p.nombre,
        p.matricula,
        p.carrera,
        p.horario,
        p.horas_requeridas,
        p.estatus,
        per.nombre AS periodo,
        per.anio AS anio_periodo,
        COALESCE(SUM(r.horas), 0) AS horas_mes,
        COALESCE((
          SELECT SUM(r2.horas)
          FROM registros r2
          WHERE r2.prestador_id = p.id
        ), 0) AS horas_acumuladas
      FROM prestadores p
      LEFT JOIN periodos per ON p.periodo_id = per.id
      LEFT JOIN registros r
        ON r.prestador_id = p.id
        AND r.fecha >= $1::date
        AND r.fecha < ($1::date + INTERVAL '1 month')
      WHERE LOWER(COALESCE(p.estatus, 'activo')) != 'archivado'
      AND p.periodo_id = $2
      GROUP BY
        p.id,
        per.nombre,
        per.anio
      ORDER BY p.nombre ASC
      `,
      [fechaInicio, periodoId],
    );

    const reporte = resultado.rows.map((prestador) => {
      const horasAcumuladas = Number(prestador.horas_acumuladas || 0);
      const horasRequeridas = Number(prestador.horas_requeridas || 480);

      return {
        ...prestador,
        horas_mes: Number(prestador.horas_mes || 0),
        horas_acumuladas: horasAcumuladas,
        horas_faltantes: Math.max(horasRequeridas - horasAcumuladas, 0),
      };
    });

    res.json({
      periodo_id: periodoId,
      reporte,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al generar el reporte mensual general.",
    });
  }
});

/* RESUMEN DEL RESPONSABLE */

app.get("/api/profesor/resumen", verificarResponsable, async (req, res) => {
  try {
    const fecha = obtenerFechaActual();
    const { periodo_id } = req.query;

    let periodoId = periodo_id ? Number(periodo_id) : null;

    if (periodo_id && (!Number.isInteger(periodoId) || periodoId <= 0)) {
      return res.status(400).json({
        mensaje: "El periodo seleccionado no es válido.",
      });
    }

    if (!periodoId) {
      const periodoActualResultado = await pool.query(
        `
        SELECT id
        FROM periodos
        WHERE es_actual = true
        LIMIT 1
        `,
      );

      if (periodoActualResultado.rows.length === 0) {
        return res.status(404).json({
          mensaje: "No hay un periodo actual configurado.",
        });
      }

      periodoId = periodoActualResultado.rows[0].id;
    }

    const resultado = await pool.query(
      `
      SELECT
        p.id,
        p.nombre,
        p.matricula,
        p.carrera,
        p.horario,
        p.horas_requeridas,
        p.estatus,
        per.nombre AS periodo,
        per.anio AS anio_periodo,
        COALESCE(SUM(r.horas), 0) AS horas_acumuladas,
        GREATEST(
        p.horas_requeridas - COALESCE(SUM(r.horas), 0),
        0
        ) AS horas_faltantes,
        (
          SELECT
            CASE
              WHEN r2.hora_entrada IS NOT NULL AND r2.hora_salida IS NULL THEN 'Entrada registrada'
              WHEN r2.hora_entrada IS NOT NULL AND r2.hora_salida IS NOT NULL THEN 'Salida registrada'
              ELSE 'Sin registro hoy'
            END
          FROM registros r2
          WHERE r2.prestador_id = p.id
          AND r2.fecha = $1
          ORDER BY r2.id DESC
          LIMIT 1
        ) AS estado_hoy
      FROM prestadores p
      LEFT JOIN registros r ON p.id = r.prestador_id
      LEFT JOIN periodos per ON p.periodo_id = per.id
      WHERE LOWER(COALESCE(p.estatus, 'activo')) != 'archivado'
      AND p.periodo_id = $2
      GROUP BY
        p.id,
        per.nombre,
        per.anio
      ORDER BY p.nombre ASC
      `,
      [fecha, periodoId],
    );

    const filas = resultado.rows.map((item) => ({
      ...item,
      estado_hoy: item.estado_hoy || "Sin registro hoy",
    }));

    res.json({
      periodo_id: periodoId,
      prestadores: filas,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener resumen del profesor.",
    });
  }
});

/* PRESTADORES ARCHIVADOS */

app.get("/api/profesor/archivados", verificarResponsable, async (req, res) => {
  try {
    const { periodo_id } = req.query;

    let periodoId = periodo_id ? Number(periodo_id) : null;

    if (periodo_id && (!Number.isInteger(periodoId) || periodoId <= 0)) {
      return res.status(400).json({
        mensaje: "El periodo seleccionado no es válido.",
      });
    }

    if (!periodoId) {
      const periodoActualResultado = await pool.query(
        `
        SELECT id
        FROM periodos
        WHERE es_actual = true
        LIMIT 1
        `,
      );

      if (periodoActualResultado.rows.length === 0) {
        return res.status(404).json({
          mensaje: "No hay un periodo actual configurado.",
        });
      }

      periodoId = periodoActualResultado.rows[0].id;
    }

    const resultado = await pool.query(
      `
      SELECT
        p.id,
        p.nombre,
        p.matricula,
        p.carrera,
        p.horario,
        p.horas_requeridas,
        p.estatus,
        per.nombre AS periodo,
        per.anio AS anio_periodo,
        COALESCE(SUM(r.horas), 0) AS horas_acumuladas,
        GREATEST(
         p.horas_requeridas - COALESCE(SUM(r.horas), 0),
         0
        ) AS horas_faltantes
      FROM prestadores p
      LEFT JOIN registros r ON p.id = r.prestador_id
      LEFT JOIN periodos per ON p.periodo_id = per.id
      WHERE LOWER(COALESCE(p.estatus, 'activo')) = 'archivado'
      AND p.periodo_id = $1
      GROUP BY
        p.id,
        per.nombre,
        per.anio
      ORDER BY p.nombre ASC
      `,
      [periodoId],
    );

    res.json({
      periodo_id: periodoId,
      prestadores: resultado.rows,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener prestadores archivados.",
    });
  }
});

/* HISTORIAL RESPONSABLE */

app.get(
  "/api/profesor/prestador/:id/registros",
  verificarResponsable,
  async (req, res) => {
    try {
      const prestadorId = req.params.id;

      const resultado = await pool.query(
        `
      SELECT
        id,
        TO_CHAR(fecha, 'YYYY-MM-DD') AS fecha,
        TO_CHAR(hora_entrada, 'HH24:MI') AS hora_entrada,
        TO_CHAR(hora_salida, 'HH24:MI') AS hora_salida,
        horas,
        actividad
      FROM registros
      WHERE prestador_id = $1
      ORDER BY fecha DESC, id DESC
      `,
        [prestadorId],
      );

      res.json(resultado.rows);
    } catch (error) {
      console.error(error);
      res.status(500).json({
        mensaje: "Error al obtener historial del prestador.",
      });
    }
  },
);

/* EDITAR REGISTRO */

app.put("/api/registros/:id", async (req, res) => {
  try {
    const registroId = req.params.id;
    const { fecha, hora_entrada, hora_salida, actividad } = req.body;

    if (!fecha) {
      return res.status(400).json({
        mensaje: "Debes seleccionar una fecha.",
      });
    }

    if (fechaEsFutura(fecha)) {
      return res.status(400).json({
        mensaje: "No puedes usar una fecha futura.",
      });
    }

    if (!hora_entrada || !hora_salida) {
      return res.status(400).json({
        mensaje: "Debes seleccionar hora de entrada y hora de salida.",
      });
    }

    const horas = calcularHoras(hora_entrada, hora_salida);

    if (horas <= 0) {
      return res.status(400).json({
        mensaje: "La hora de salida debe ser mayor que la hora de entrada.",
      });
    }

    const registroActualResultado = await pool.query(
      `
      SELECT id, prestador_id
      FROM registros
      WHERE id = $1
      `,
      [registroId],
    );

    if (registroActualResultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "Registro no encontrado.",
      });
    }

    const registroActual = registroActualResultado.rows[0];

    const cruceResultado = await pool.query(
      `
      SELECT id
      FROM registros
      WHERE prestador_id = $1
      AND fecha = $2
      AND hora_entrada < $3
      AND hora_salida > $4
      AND id != $5
      LIMIT 1
      `,
      [
        registroActual.prestador_id,
        fecha,
        hora_salida,
        hora_entrada,
        registroId,
      ],
    );

    if (cruceResultado.rows.length > 0) {
      return res.status(409).json({
        mensaje: "Ya existe otro registro que se cruza con ese horario.",
      });
    }

    await pool.query(
      `
      UPDATE registros
      SET fecha = $1, hora_entrada = $2, hora_salida = $3, horas = $4, actividad = $5
      WHERE id = $6
      `,
      [fecha, hora_entrada, hora_salida, horas, actividad || "", registroId],
    );

    res.json({
      mensaje: "Registro actualizado correctamente.",
      horas,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al actualizar el registro.",
    });
  }
});

/* ELIMINAR REGISTRO INDIVIDUAL */

app.delete("/api/registros/:id", verificarResponsable, async (req, res) => {
  try {
    const registroId = req.params.id;

    const registroResultado = await pool.query(
      `
      SELECT id
      FROM registros
      WHERE id = $1
      `,
      [registroId],
    );

    if (registroResultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "Registro no encontrado.",
      });
    }

    await pool.query(
      `
      DELETE FROM registros
      WHERE id = $1
      `,
      [registroId],
    );

    res.json({
      mensaje: "Registro eliminado correctamente.",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al eliminar el registro.",
    });
  }
});

/* EDITAR DATOS DEL PRESTADOR */

app.put("/api/prestadores/:id", verificarResponsable, async (req, res) => {
  try {
    const prestadorId = req.params.id;

    let {
      nombre,
      matricula,
      carrera,
      horario,
      horas_requeridas,
      periodo,
      anio_periodo,
    } = req.body;

    nombre = nombre ? nombre.trim() : "";
    matricula = matricula ? matricula.trim() : "";
    carrera = carrera ? carrera.trim() : "";
    horario = horario ? horario.trim() : "";
    horas_requeridas = Number(horas_requeridas);

    periodo = periodo ? periodo.trim() : "";
    anio_periodo = anio_periodo || null;

    if (!nombre) {
      return res.status(400).json({ mensaje: "El nombre es obligatorio." });
    }

    if (!matricula) {
      return res.status(400).json({ mensaje: "La matrícula es obligatoria." });
    }

    if (!carrera) {
      return res.status(400).json({ mensaje: "La carrera es obligatoria." });
    }

    if (!horario) {
      return res.status(400).json({ mensaje: "El horario es obligatorio." });
    }

    if (!horas_requeridas || horas_requeridas <= 0) {
      return res.status(400).json({
        mensaje: "Las horas requeridas deben ser mayor a 0.",
      });
    }

    const prestadorResultado = await pool.query(
      `
      SELECT id
      FROM prestadores
      WHERE id = $1
      `,
      [prestadorId],
    );

    if (prestadorResultado.rows.length === 0) {
      return res.status(404).json({
        mensaje: "Prestador no encontrado.",
      });
    }

    const matriculaResultado = await pool.query(
      `
      SELECT id
      FROM prestadores
      WHERE matricula = $1
      AND id != $2
      `,
      [matricula, prestadorId],
    );

    if (matriculaResultado.rows.length > 0) {
      return res.status(409).json({
        mensaje: "Ya existe otro prestador con esa matrícula.",
      });
    }

    let periodoSeleccionado = null;

    if (periodo || anio_periodo) {
      periodoSeleccionado = await obtenerOCrearPeriodo(periodo, anio_periodo);

      if (!periodoSeleccionado) {
        return res.status(400).json({
          mensaje: "El periodo seleccionado no es válido.",
        });
      }
    }

    await pool.query(
      `
      UPDATE prestadores
      SET nombre = $1,
          matricula = $2,
          carrera = $3,
          horario = $4,
          horas_requeridas = $5,
          periodo_id = COALESCE($6, periodo_id)
      WHERE id = $7
      `,
      [
        nombre,
        matricula,
        carrera,
        horario,
        horas_requeridas,
        periodoSeleccionado ? periodoSeleccionado.id : null,
        prestadorId,
      ],
    );

    res.json({
      mensaje: "Datos del prestador actualizados correctamente.",
      periodo: periodoSeleccionado
        ? `${periodoSeleccionado.nombre} ${periodoSeleccionado.anio}`
        : null,
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        mensaje: "Ya existe otro prestador con esa matrícula.",
      });
    }

    console.error(error);
    res.status(500).json({
      mensaje: "Error al actualizar los datos del prestador.",
    });
  }
});

/* FINALIZAR PRESTADOR */

app.patch(
  "/api/prestadores/:id/finalizar",
  verificarResponsable,
  async (req, res) => {
    try {
      const prestadorId = req.params.id;

      const prestadorResultado = await pool.query(
        `
      SELECT id, nombre, estatus
      FROM prestadores
      WHERE id = $1
      `,
        [prestadorId],
      );

      if (prestadorResultado.rows.length === 0) {
        return res.status(404).json({
          mensaje: "Prestador no encontrado.",
        });
      }

      const prestador = prestadorResultado.rows[0];

      if (prestador.estatus === "finalizado") {
        return res.status(409).json({
          mensaje: "Este prestador ya está marcado como finalizado.",
        });
      }

      await pool.query(
        `
      UPDATE prestadores
      SET estatus = 'finalizado'
      WHERE id = $1
      `,
        [prestadorId],
      );

      res.json({
        mensaje: "Prestador marcado como finalizado correctamente.",
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({
        mensaje: "Error al finalizar prestador.",
      });
    }
  },
);

/* REACTIVAR PRESTADOR */

app.patch(
  "/api/prestadores/:id/activar",
  verificarResponsable,
  async (req, res) => {
    try {
      const prestadorId = req.params.id;

      const prestadorResultado = await pool.query(
        `
      SELECT id, nombre, estatus
      FROM prestadores
      WHERE id = $1
      `,
        [prestadorId],
      );

      if (prestadorResultado.rows.length === 0) {
        return res.status(404).json({
          mensaje: "Prestador no encontrado.",
        });
      }

      const prestador = prestadorResultado.rows[0];

      if (prestador.estatus === "activo") {
        return res.status(409).json({
          mensaje: "Este prestador ya se encuentra activo.",
        });
      }

      await pool.query(
        `
      UPDATE prestadores
      SET estatus = 'activo'
      WHERE id = $1
      `,
        [prestadorId],
      );

      res.json({
        mensaje: "Prestador reactivado correctamente.",
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({
        mensaje: "Error al reactivar prestador.",
      });
    }
  },
);

/* ARCHIVAR PRESTADOR */

app.patch(
  "/api/prestadores/:id/archivar",
  verificarResponsable,
  async (req, res) => {
    try {
      const prestadorId = req.params.id;

      const prestadorResultado = await pool.query(
        `
      SELECT id, nombre, estatus
      FROM prestadores
      WHERE id = $1
      `,
        [prestadorId],
      );

      if (prestadorResultado.rows.length === 0) {
        return res.status(404).json({
          mensaje: "Prestador no encontrado.",
        });
      }

      const prestador = prestadorResultado.rows[0];

      if (prestador.estatus === "archivado") {
        return res.status(409).json({
          mensaje: "Este prestador ya se encuentra archivado.",
        });
      }

      await pool.query(
        `
      UPDATE prestadores
      SET estatus = 'archivado'
      WHERE id = $1
      `,
        [prestadorId],
      );

      res.json({
        mensaje:
          "Prestador archivado correctamente. Ya no aparecerá en la tabla principal.",
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({
        mensaje: "Error al archivar prestador.",
      });
    }
  },
);

/* PRESTADORES PARA REPORTES */

app.get("/api/reportes/prestadores", verificarResponsable, async (req, res) => {
  try {
    const { periodo_id } = req.query;

    let periodoId = periodo_id ? Number(periodo_id) : null;

    if (periodo_id && (!Number.isInteger(periodoId) || periodoId <= 0)) {
      return res.status(400).json({
        mensaje: "El periodo seleccionado no es válido.",
      });
    }

    if (!periodoId) {
      const periodoActualResultado = await pool.query(
        `
        SELECT id
        FROM periodos
        WHERE es_actual = true
        LIMIT 1
        `,
      );

      if (periodoActualResultado.rows.length === 0) {
        return res.status(404).json({
          mensaje: "No hay un periodo actual configurado.",
        });
      }

      periodoId = periodoActualResultado.rows[0].id;
    }

    const resultado = await pool.query(
      `
      SELECT 
        p.id,
        p.nombre,
        p.matricula,
        p.carrera,
        COALESCE(p.estatus, 'activo') AS estatus,
        per.nombre AS periodo,
        per.anio AS anio_periodo
      FROM prestadores p
      LEFT JOIN periodos per ON p.periodo_id = per.id
      WHERE LOWER(COALESCE(p.estatus, 'activo')) != 'archivado'
      AND p.periodo_id = $1
      ORDER BY p.nombre ASC
      `,
      [periodoId],
    );

    res.json({
      periodo_id: periodoId,
      prestadores: resultado.rows,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener prestadores para reportes.",
    });
  }
});

/* PRUEBA */

app.get("/api/prueba", (req, res) => {
  res.json({
    mensaje: "Servidor funcionando correctamente",
  });
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});
